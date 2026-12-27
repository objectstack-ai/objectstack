// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#43562] A refused save of an installed app's item names the way that works.
 *
 * The administrator of an installed app has no source to edit and nothing to
 * redeploy, so a refusal that prescribes either hides the way the platform has:
 * an extension in the app's paired `.custom` package (`object`, `picklist`), a
 * declared override there (every type `isOpenOverrideType` answers for), or the
 * adjustment in Setup (`position`, `permission`, ADR-0168 D3.2 / D3.3).
 *
 * This file pins what the refusal says: the way, on every door that refuses the
 * save, with the code, the status and `lockSource` each door always answered,
 * whole under the REST door's 500-character bound. That each way is accepted
 * when it is followed is pinned where the doors live:
 * `packages/runtime/src/domains/refused-save-names-the-way-43562.test.ts`.
 */
// Pays the lint root's first load at collection, never inside a clocked case.
import './lint-root-preload.testkit.js';
import { describe, expect, it } from 'vitest';
import { DEFAULT_METADATA_TYPE_REGISTRY } from '@objectstack/spec/kernel';
import { ObjectStackProtocolImplementation } from './protocol.js';
import { isOpenOverrideType, managedItemSealedSentence } from './packaged-base-regime.js';

/** 60 characters: longer than any package id this repository ships. */
const BASE = `com.example.${'x'.repeat(48)}`;
const PAIR = `${BASE}.custom`;
/** A writable package of the customer's, which depends on `BASE`. */
const OTHER = 'com.example.other';
const HELD = 'pkg_held';
/** 88 characters, the bound every sealed sentence is held to. */
const LONG = `pkg_${'x'.repeat(84)}`;
/** `truncateClientMessage` keeps a message only while it is SHORTER than this. */
const REST_BOUND = 500;

/** One read-only package that ships `HELD` and `LONG` under every type, its pair (unless `pair: false`), and `OTHER`. */
function protocolOn(environmentId: string | undefined, options: { scope?: string; pair?: boolean } = {}): any {
    const manifests: Record<string, Record<string, unknown>> = {
        [BASE]: { id: BASE, version: '3.2.0', namespace: 'pkg', ...(options.scope ? { scope: options.scope } : {}) },
        ...(options.pair === false
            ? {}
            : { [PAIR]: { id: PAIR, version: '0.1.0', namespace: 'pkg_custom', dependencies: { [BASE]: '^3' } } }),
        [OTHER]: { id: OTHER, version: '1.0.0', namespace: 'other', dependencies: { [BASE]: '^3' } },
    };
    const record = (id: string) => (manifests[id] ? { manifest: manifests[id] } : undefined);
    const registry = {
        getArtifactItem: (_type: string, name: string) =>
            (name === HELD || name === LONG ? { name, label: name, _packageId: BASE, _provenance: 'package' } : undefined),
        getPackage: record,
        getAllPackages: () => Object.keys(manifests).map(record),
    };
    return new ObjectStackProtocolImplementation(
        { registry, manifests: new Map([[BASE, {}]]) } as never, () => new Map(), environmentId,
    );
}

const thrown = (run: Promise<unknown>): Promise<any> => run.then(() => undefined, (e: any) => e);
const save = (p: any, type: string, name: string, packageId?: string) => thrown(p.saveMetaItem({
    type, name, item: { name, label: 'Mine' }, mode: 'draft', ...(packageId === undefined ? {} : { packageId }),
}));

const SEALED = { code: 'NOT_OVERRIDABLE', status: 403, lockSource: undefined };
const LOCKED = { code: 'ITEM_LOCKED', status: 403, lockSource: 'package' };
const envelope = (e: any) => ({ code: e?.code, status: e?.status, lockSource: e?.lockSource });

const EXTEND_PICKLIST = "To add values (named `…__c`) to an installed app's picklist, save a `picklist_extension` under its "
    + "name in the app's paired `.custom` package (PUT /api/v1/meta/picklist_extension/:name, {extend, options}). "
    + 'A kernel package has no such pair.';
const EXTEND_OBJECT = "To add fields or validation rules (named `…__c`) to an installed app's object, or relabel it, save an "
    + "`object_extension` under its name in the app's paired `.custom` package "
    + '(PUT /api/v1/meta/object_extension/:name, {extend, fields}). Kernel objects take none.';
const ADJUST_POSITION = "To change which permission sets an installed app's position grants, adjust it in Setup, "
    + 'or PUT /api/v1/security/positions/:name/adjustment, {addSets, removeSets}. '
    + 'An audience, built-in or platform position takes no adjustment.';
const ADJUST_PERMISSION = 'Adjust it in Setup (PUT /api/v1/security/permission-sets/:name/adjustment; not a platform set), '
    + 'or clone it under a new name to customize it (the "Save as new" action on the permission set, '
    + 'or POST /api/v1/security/permission-sets/:name/clone).';
const OVERRIDE = (type: string) => `To change an installed app's \`${type}\`, save the whole item under its name in the app's `
    + 'paired `.custom` package, with `overrides: {package, basedOn}` naming this package and its version '
    + `(PUT /api/v1/meta/${type}/:name). A kernel package has no such pair.`;

/** The card's types a declared override opens, and `form`, which the closed list opens too. */
const REPLACED_WHOLE = ['app', 'book', 'dataset', 'doc', 'form', 'mapping', 'page'] as const;

/** No remedy of an installed app is its source, and none is the hatch. */
const expectNoDeadEnd = (message: string, label: string) => {
    expect(message, label).not.toMatch(/redeploy|source artifact|Declare it in source/i);
    expect(message, label).not.toMatch(/set OS_METADATA_WRITABLE/);
};

for (const environmentId of [undefined, 'env_1']) {
    const kernel = environmentId ? 'environment' : 'host-config';

    describe(`[#43562] the refused save names the way that works (${kernel} kernel)`, () => {
        for (const [type, way] of [
            ['object', EXTEND_OBJECT],
            ['picklist', EXTEND_PICKLIST],
            ['position', ADJUST_POSITION],
            ['permission', ADJUST_PERMISSION],
        ] as const) {
            it(`\`${type}\`: naming no package, or the app's pair`, async () => {
                const p = protocolOn(environmentId);
                for (const packageId of [undefined, PAIR]) {
                    for (const name of [HELD, LONG]) {
                        const e = await save(p, type, name, packageId);
                        const label = `${packageId === undefined ? 'no package' : 'the pair'}, ${name.length} characters`;
                        expect(envelope(e), `${label}: ${e?.message}`).toEqual(SEALED);
                        expect(e.message, label).toContain(`'${type}/${name}' is provided by a managed package and is sealed`);
                        expect(e.message, label).toContain(way);
                        expect(e.message.length, label).toBeLessThan(REST_BOUND);
                        expectNoDeadEnd(e.message, label);
                    }
                }
            });
        }

        for (const [type, way] of [
            ['object', EXTEND_OBJECT],
            ['position', ADJUST_POSITION],
            ['permission', ADJUST_PERMISSION],
            ...REPLACED_WHOLE.map((t) => [t, OVERRIDE(t)] as const),
        ] as const) {
            it(`\`${type}\`: naming the app's own package`, async () => {
                const e = await save(protocolOn(environmentId), type, HELD, BASE);
                expect(envelope(e), String(e?.message)).toEqual(LOCKED);
                expect(e.packageId).toBe(BASE);
                expect(e.message.startsWith(`Cannot overlay '${type}' in package '${BASE}': that package is read-only`)).toBe(true);
                expect(e.message).toContain(way);
                expect(e.message.length).toBeLessThan(REST_BOUND);
                expectNoDeadEnd(e.message, type);
            });
        }

        it('`picklist`: naming the app\'s own package, a code-only type keeps NOT_OVERRIDABLE and reads the same sentence', async () => {
            const e = await save(protocolOn(environmentId), 'picklist', HELD, BASE);
            expect(envelope(e), String(e?.message)).toEqual(SEALED);
            expect(e.message).toBe(managedItemSealedSentence('picklist', HELD, 'save'));
            expect(e.message).toContain(EXTEND_PICKLIST);
        });

        it('`picklist`: a body that declares `overrides` is told the extension too, not to wait for a new version', async () => {
            const p = protocolOn(environmentId);
            for (const name of [HELD, LONG]) {
                const e = await thrown(p.saveMetaItem({
                    type: 'picklist', name, packageId: PAIR, mode: 'draft',
                    item: { name, label: 'Mine', options: [], overrides: { package: BASE, basedOn: '3.2.0' } },
                }));
                expect(envelope(e), String(e?.message)).toEqual(SEALED);
                expect(e.message).toContain(`Remove \`overrides\`. ${EXTEND_PICKLIST}`);
                expect(e.message).not.toMatch(/new version|package source/);
                expect(e.message.length).toBeLessThan(REST_BOUND);
            }
        });

        it('control: a NEW picklist still has only its source, and is told so', async () => {
            const e = await save(protocolOn(environmentId), 'picklist', 'pkg_free', PAIR);
            expect(envelope(e), String(e?.message)).toEqual({ code: 'NOT_CREATABLE', status: 403, lockSource: undefined });
            expect(e.message).toContain('Declare it in source (**/*.picklist.ts) and redeploy.');
            expect(e.message).not.toContain('picklist_extension');
        });
    });
}

describe('[#43562] the types are read from the closed list, and nothing is promised where nothing works', () => {
    const p = protocolOn('env_1');
    const lockedMessage = (type: string): string | undefined => {
        const e = p.packagedBaseRefusal({ type, name: HELD, operation: 'save', packageId: BASE });
        return e === null ? undefined : String(e.message);
    };

    it('every sealed type a declared override opens is told the override, except the two with a row of their own', () => {
        const told = DEFAULT_METADATA_TYPE_REGISTRY.map((e) => e.type)
            .filter((type) => lockedMessage(type)?.includes('`overrides: {package, basedOn}`'));
        const open = DEFAULT_METADATA_TYPE_REGISTRY
            .filter((e) => !e.allowEnvironmentOverlay && isOpenOverrideType(e.type) && !['flow', 'action'].includes(e.type))
            .map((e) => e.type);
        expect(told.sort()).toEqual(open.sort());
        expect(told).toEqual([...REPLACED_WHOLE]);
    });

    it('a type with no way of its own keeps the source remedy (`hook`)', () => {
        expect(lockedMessage('hook')).toContain('Edit the source artifact and redeploy.');
        expect(managedItemSealedSentence('hook', HELD, 'save').endsWith('lists the names in use.')).toBe(true);
    });

    it('a removal is offered no adjustment and no extension: neither removes anything', () => {
        for (const type of ['object', 'picklist', 'position', 'permission']) {
            const message = managedItemSealedSentence(type, HELD, 'delete');
            expect(message, type).not.toMatch(/adjust|_extension/i);
        }
        // The permission set's removal keeps the clone.
        expect(managedItemSealedSentence('permission', HELD, 'delete')).toContain('Clone it under a new name');
    });

    it('no sentence sends a position or permission-set change through `/meta` (ADR-0168 D3.2, D3.3)', () => {
        for (const type of ['position', 'permission']) {
            for (const message of [lockedMessage(type), managedItemSealedSentence(type, HELD, 'save')]) {
                expect(message, type).toBeDefined();
                expect(message, type).not.toMatch(/position_extension|permission_extension/);
            }
        }
    });
});

/**
 * A kernel package (scope `system` / `cloud`) is given no paired package in
 * this version: the ensure door answers `409`. So the save of one of its items
 * may not be sent to one, whoever writes it.
 */
describe('[#43562] an item a kernel package ships: no sentence names a package it does not have', () => {
    const KERNEL_OPEN = [...REPLACED_WHOLE, 'flow', 'action'] as const;

    for (const scope of ['system', 'cloud']) {
        for (const type of KERNEL_OPEN) {
            it(`\`${type}\`, scope \`${scope}\`: naming no package or another package, the way is an item of one's own`, async () => {
                const p = protocolOn('env_1', { scope, pair: false });
                for (const packageId of [undefined, OTHER]) {
                    for (const name of [HELD, LONG]) {
                        const e = await save(p, type, name, packageId);
                        const label = `${packageId ?? 'no package'}, ${name.length} characters`;
                        expect(envelope(e), `${label}: ${e?.message}`).toEqual(SEALED);
                        expect(e.message, label).toContain('ernel objects are not customizable in this version');
                        expect(e.message, label).toContain('under a new name');
                        expect(e.message, label).not.toMatch(/\.custom|[Dd]eclare an override|may declare/);
                        expect(e.message.length, label).toBeLessThan(REST_BOUND);
                        expectNoDeadEnd(e.message, label);
                    }
                }
            });
        }
    }

    it('`page` names the kernel package and where the new item is saved; `flow` and `action` keep their switch', async () => {
        const p = protocolOn('env_1', { scope: 'system', pair: false });
        expect((await save(p, 'page', HELD)).message).toBe(`${managedItemSealedSentence('page', HELD, 'save')} It ships in kernel `
            + `package '${BASE}' (scope 'system'): kernel objects are not customizable in this version. `
            + 'To have your own, save it under a new name in a writable package.');
        for (const [type, route] of [['flow', '/api/v1/automation/:name/toggle'], ['action', '/api/v1/actions/_activation/']] as const) {
            expect((await save(p, type, HELD)).message, type).toContain('Kernel objects are not customizable in this version: '
                + `save your own under a new name, or switch it off (POST ${route}`);
        }
    });

    it('a pair an earlier version created still takes the declaration, so it is still named', async () => {
        const p = protocolOn('env_1', { scope: 'system' });
        for (const packageId of [undefined, PAIR]) {
            expect((await save(p, 'page', HELD, packageId)).message).toContain(`declare an override from '${PAIR}'`);
            expect((await save(p, 'flow', HELD, packageId)).message).toContain(`Declare an override from '${PAIR}'`);
        }
    });

    it('control: an installed app\'s item is told the pair, installed yet or not', async () => {
        for (const pair of [true, false]) {
            const p = protocolOn('env_1', { pair });
            expect((await save(p, 'page', HELD)).message).toBe(`${managedItemSealedSentence('page', HELD, 'save')} To change it, declare `
                + `an override from '${PAIR}' (overrides: { package: '${BASE}', basedOn }), or rename the item.`);
            expect((await save(p, 'page', HELD, OTHER)).message).toBe(`${managedItemSealedSentence('page', HELD, 'save')} To change it, `
                + `rename the item: only '${PAIR}' may declare an override of '${BASE}'.`);
            for (const type of ['flow', 'action']) {
                expect((await save(p, type, HELD)).message, type)
                    .toContain(`Declare an override from '${PAIR}' or rename it to customize it, or switch it off (`);
                expect((await save(p, type, HELD, OTHER)).message, type)
                    .toContain(`Rename it to customize it (only '${PAIR}' may declare an override of '${BASE}'), or switch it off (`);
            }
        }
    });
});
