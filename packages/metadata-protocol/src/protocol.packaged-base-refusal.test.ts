// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#20679, ADR-0126 §2] `packagedBaseRefusal` — the `/meta` door's
 * locked-base verdict, as a value, for a second door onto the same artifact.
 *
 * It is not a new rule. It hands out the SAME verdict `saveMetaItem` and
 * `deleteMetaItem` reach — the package doors both now call, lifted out of them
 * unchanged, `refusePackagedBaseOverride` / `refusePackagedBaseRemoval` — so this file
 * pins two things and only two:
 *
 *  1. it answers exactly what those two methods throw for the same item (the
 *     ONE-emitter claim: same code, status and sentence);
 *  2. its matrix is the metadata door's matrix, including the answers that are
 *     deliberately `null` — a name no package ships, a Regime O overlay type,
 *     and the #6960 delete carve-out. [ADR-0131 D6] The operator hatch is no
 *     longer one of them: managed content is sealed, so the verdict on an item
 *     a managed package ships is the same with `OS_METADATA_WRITABLE` set or
 *     not. [#22411] The legacy spelling `OBJECTSTACK_METADATA_WRITABLE`, which
 *     11.0 removed, is not read at all: the hatch is shut under it.
 *
 * The registry double serves `getArtifactItem`, which is all the verdict
 * reads, and `getRegisteredTypes`, which the type listing reads to show the
 * hatch shut under the removed spelling; what `getArtifactItem` returns is what the real `SchemaRegistry` returns for an
 * artifact a code package registered (`_packageId` stamped, package
 * provenance). `@objectstack/objectql` cannot be imported here: it depends on
 * this package.
 */
// Pays the lint root's first load at collection, never inside a clocked case.
import './lint-root-preload.testkit.js';
import { afterEach, describe, expect, it } from 'vitest';
import { assertEngineDeleteDispatch, assertEngineFindOnePredicate, assertEngineUpdateDispatch, installedManifestsOf } from '@objectstack/metadata-core';
import { DEFAULT_METADATA_TYPE_REGISTRY, OVERRIDE_TYPE_CLASSIFICATION } from '@objectstack/spec/kernel';
import { ObjectStackProtocolImplementation } from './protocol.js';
import { judgeOverrideWrite } from './protocol-packaged-base-refusal.js';
import { resetEnvWritableMetadataTypes } from './sys-metadata-repository.js';

const PACKAGE_ID = 'com.example.pkg';

const shipped = (name: string, extra: Record<string, unknown> = {}) =>
    ({ name, label: name, _packageId: PACKAGE_ID, _provenance: 'package', ...extra });

/**
 * Packaged artifacts of three regimes: behavioral (`flow`), overlay (`view`), rolled-back overlay (`page`) —
 * plus `action` and `permission`, which ADR-0126 §3 also puts in Regime C, each with its own sanctioned path.
 */
const ARTIFACTS = new Map<string, Map<string, unknown>>([
    ['flow', new Map([['pkg_flow', shipped('pkg_flow', { type: 'autolaunched', nodes: [], edges: [] })]])],
    ['view', new Map([['pkg_view', shipped('pkg_view')]])],
    ['page', new Map([['pkg_page', shipped('pkg_page')]])],
    ['action', new Map([['pkg_action', shipped('pkg_action')]])],
    ['permission', new Map([['pkg_perm', shipped('pkg_perm')]])],
]);

function protocolOn(environmentId: string | undefined): ObjectStackProtocolImplementation {
    const registry = {
        getArtifactItem: (type: string, name: string) => ARTIFACTS.get(type)?.get(name),
        getRegisteredTypes: () => Array.from(ARTIFACTS.keys()),
    };
    return new ObjectStackProtocolImplementation({ registry } as never, () => new Map(), environmentId);
}

const shape = (e: any) => (e ? { code: e.code, status: e.status } : null);

afterEach(() => {
    delete process.env.OS_METADATA_WRITABLE;
    delete process.env.OBJECTSTACK_METADATA_WRITABLE;
    ObjectStackProtocolImplementation.resetEnvWritableCache();
    resetEnvWritableMetadataTypes();
});

describe('packagedBaseRefusal — the /meta door\'s locked-base verdict, handed to a second door', () => {
    for (const environmentId of [undefined, 'env_1']) {
        it(`refuses a packaged flow's save AND removal on ${environmentId ? 'an environment' : 'a host-config'} kernel`, () => {
            const p = protocolOn(environmentId);
            expect(shape(p.packagedBaseRefusal({ type: 'flow', name: 'pkg_flow', operation: 'save' })))
                .toEqual({ code: 'NOT_OVERRIDABLE', status: 403 });
            expect(shape(p.packagedBaseRefusal({ type: 'flow', name: 'pkg_flow', operation: 'delete' })))
                .toEqual({ code: 'NOT_OVERRIDABLE', status: 403 });
        });
    }

    it('ONE emitter: the value equals what saveMetaItem / deleteMetaItem throw for the same item', async () => {
        const p = protocolOn('env_1');
        const thrownBy = (run: Promise<unknown>) => run.then(() => undefined, (e: any) => e);

        const save = await thrownBy(p.saveMetaItem({ type: 'flow', name: 'pkg_flow', item: { name: 'pkg_flow', label: 'x' } }));
        const saveVerdict: any = p.packagedBaseRefusal({ type: 'flow', name: 'pkg_flow', operation: 'save' });
        expect({ ...shape(save), message: save?.message }).toEqual({ ...shape(saveVerdict), message: saveVerdict?.message });

        const del = await thrownBy(p.deleteMetaItem({ type: 'flow', name: 'pkg_flow' }));
        const delVerdict: any = p.packagedBaseRefusal({ type: 'flow', name: 'pkg_flow', operation: 'delete' });
        expect({ ...shape(del), message: del?.message }).toEqual({ ...shape(delVerdict), message: delVerdict?.message });
    });

    it('folds the type at the producer — a plural spelling cannot address around the lock', () => {
        const p = protocolOn(undefined);
        expect(shape(p.packagedBaseRefusal({ type: 'flows', name: 'pkg_flow', operation: 'save' })))
            .toEqual({ code: 'NOT_OVERRIDABLE', status: 403 });
    });

    it('a name no code package ships is not locked — creation is not this verdict\'s question', () => {
        const p = protocolOn(undefined);
        expect(p.packagedBaseRefusal({ type: 'flow', name: 'customer_flow', operation: 'save' })).toBeNull();
        expect(p.packagedBaseRefusal({ type: 'flow', name: 'customer_flow', operation: 'delete' })).toBeNull();
    });

    it('a Regime O overlay type (allowEnvironmentOverlay) is never refused on this ground', () => {
        const p = protocolOn(undefined);
        expect(p.packagedBaseRefusal({ type: 'view', name: 'pkg_view', operation: 'save' })).toBeNull();
        expect(p.packagedBaseRefusal({ type: 'view', name: 'pkg_view', operation: 'delete' })).toBeNull();
    });

    it('mirrors the #6960 carve-out: a rolled-back overlay type refuses the write but not the removal', () => {
        const p = protocolOn(undefined);
        expect(shape(p.packagedBaseRefusal({ type: 'page', name: 'pkg_page', operation: 'save' })))
            .toEqual({ code: 'NOT_OVERRIDABLE', status: 403 });
        expect(p.packagedBaseRefusal({ type: 'page', name: 'pkg_page', operation: 'delete' })).toBeNull();
    });

    it('a lookup that FAILS is re-raised, never handed out as a verdict', () => {
        // The lifted helpers throw, as the inline code did; only the refusal is
        // turned into a value. A registry that cannot answer must not become a
        // well-formed "refused" (or "allowed") — it stays the fault it is.
        const registry = { getArtifactItem: () => { throw new Error('registry unreadable'); } };
        const p = new ObjectStackProtocolImplementation({ registry } as never, () => new Map(), undefined);
        expect(() => p.packagedBaseRefusal({ type: 'flow', name: 'pkg_flow', operation: 'save' }))
            .toThrow('registry unreadable');
        expect(() => p.packagedBaseRefusal({ type: 'flow', name: 'pkg_flow', operation: 'delete' }))
            .toThrow('registry unreadable');
    });

    // [ADR-0131 D6] Managed content is sealed: the hatch opens neither verb on
    // an item a managed package ships — the verdict is the one it gives with
    // the hatch shut, sentence included. Every door that asks this verdict (the
    // `/automation` doors, the read envelope) inherits that.
    for (const environmentId of [undefined, 'env_1']) {
        it(`OS_METADATA_WRITABLE=flow,page does not open a managed item (${environmentId ? 'environment' : 'host-config'} kernel)`, () => {
            const shut = protocolOn(environmentId);
            const sealed = {
                save: shut.packagedBaseRefusal({ type: 'flow', name: 'pkg_flow', operation: 'save' }) as any,
                delete: shut.packagedBaseRefusal({ type: 'flow', name: 'pkg_flow', operation: 'delete' }) as any,
                page: shut.packagedBaseRefusal({ type: 'page', name: 'pkg_page', operation: 'save' }) as any,
            };
            process.env.OS_METADATA_WRITABLE = 'flow,page';
            ObjectStackProtocolImplementation.resetEnvWritableCache();
            const p = protocolOn(environmentId);
            const open = {
                save: p.packagedBaseRefusal({ type: 'flow', name: 'pkg_flow', operation: 'save' }) as any,
                delete: p.packagedBaseRefusal({ type: 'flow', name: 'pkg_flow', operation: 'delete' }) as any,
                page: p.packagedBaseRefusal({ type: 'page', name: 'pkg_page', operation: 'save' }) as any,
            };
            for (const verb of ['save', 'delete', 'page'] as const) {
                expect(shape(open[verb]), verb).toEqual({ code: 'NOT_OVERRIDABLE', status: 403 });
                expect(open[verb].message, verb).toBe(sealed[verb].message);
            }
            // The #6960 carve-out and the regime-O overlay keep their `null`.
            expect(p.packagedBaseRefusal({ type: 'page', name: 'pkg_page', operation: 'delete' })).toBeNull();
            expect(p.packagedBaseRefusal({ type: 'view', name: 'pkg_view', operation: 'save' })).toBeNull();
        });
    }

    // [#22411] The legacy spelling `OBJECTSTACK_METADATA_WRITABLE` was removed in
    // 11.0, and the protocol now reads the setting through the repository's one
    // reader, which reads the preferred spelling only. Under the legacy
    // spelling alone the hatch is SHUT: the type listing reports no env
    // override, and every verdict is the one the shut hatch gives. Control: the
    // preferred spelling still opens the listing.
    for (const environmentId of [undefined, 'env_1']) {
        it(`OBJECTSTACK_METADATA_WRITABLE=flow,page is not read — the hatch is shut (${environmentId ? 'environment' : 'host-config'} kernel)`, async () => {
            const shut = protocolOn(environmentId);
            const sealed = {
                save: shut.packagedBaseRefusal({ type: 'flow', name: 'pkg_flow', operation: 'save' }) as any,
                delete: shut.packagedBaseRefusal({ type: 'flow', name: 'pkg_flow', operation: 'delete' }) as any,
                page: shut.packagedBaseRefusal({ type: 'page', name: 'pkg_page', operation: 'save' }) as any,
            };
            const hatchOf = async (p: ObjectStackProtocolImplementation) => {
                const { entries } = await (p as any).getMetaTypes();
                return Object.fromEntries(['flow', 'page'].map((t) => {
                    const e = entries.find((x: any) => x.type === t);
                    return [t, { allowEnvironmentOverlay: e?.allowEnvironmentOverlay, overrideSource: e?.overrideSource }];
                }));
            };
            const SHUT = { allowEnvironmentOverlay: false, overrideSource: 'registry' };
            expect(await hatchOf(shut)).toEqual({ flow: SHUT, page: SHUT });

            process.env.OBJECTSTACK_METADATA_WRITABLE = 'flow,page';
            ObjectStackProtocolImplementation.resetEnvWritableCache();
            const legacy = protocolOn(environmentId);
            expect(await hatchOf(legacy)).toEqual({ flow: SHUT, page: SHUT });
            for (const verb of ['save', 'delete', 'page'] as const) {
                const verdict: any = verb === 'page'
                    ? legacy.packagedBaseRefusal({ type: 'page', name: 'pkg_page', operation: 'save' })
                    : legacy.packagedBaseRefusal({ type: 'flow', name: 'pkg_flow', operation: verb });
                expect(shape(verdict), verb).toEqual({ code: 'NOT_OVERRIDABLE', status: 403 });
                expect(verdict.message, verb).toBe(sealed[verb].message);
            }

            // Control: the preferred spelling is read, so the same names open the listing.
            process.env.OS_METADATA_WRITABLE = 'flow,page';
            ObjectStackProtocolImplementation.resetEnvWritableCache();
            const OPEN = { allowEnvironmentOverlay: true, overrideSource: 'env' };
            expect(await hatchOf(protocolOn(environmentId))).toEqual({ flow: OPEN, page: OPEN });
        });
    }
});

/**
 * [#20819, ADR-0126 §2] The refusal's SENTENCE is chosen per regime, from one
 * table keyed on the type's declared regime. The code, the status and which
 * writes are refused are the matrix above, unchanged.
 *
 * A Regime C type (`flow`) names Regime C's sanctioned paths — the clone under
 * a new name (§7.1) and the enable/disable switch (§7.2) — cites ADR-0126, and
 * names neither the `OS_METADATA_WRITABLE` hatch nor a redeploy an installed
 * package's administrator cannot make. [#20910] So do `action` and
 * `permission`, from their own rows: an action names its activation switch and
 * no clone (the action-clone half is not chartered), a permission set names its
 * clone and no switch. Every type with no regime reads the managed seal (the
 * control: `page`). [ADR-0131 D6] Every one of them names the managed package
 * first: the install mode is what the refusal is about.
 */
describe('packagedBaseRefusal — the sentence is chosen per ADR-0126 regime', () => {
    const CLONE = 'POST /api/v1/automation/:name/clone';
    const TOGGLE = 'POST /api/v1/automation/:name/toggle';
    const ADR_0126 = 'docs/adr/0126-packaged-metadata-customization-model.md';

    /**
     * [#23577] The package-less sentence every regime-less type's write reads
     * (`refusePackagedBaseOverride`): what the door knows and where the names
     * are listed — no create advice, no source-artifact advice, no hatch.
     */
    const SEALED_SAVE = (type: string, name: string) =>
        `'${type}/${name}' is provided by a managed package and is sealed: it cannot be written here. `
        + `GET /api/v1/meta/${type} lists the names in use.`;
    /** …and its removal twin (`refusePackagedBaseRemoval`), which has no remedy to name. */
    const SEALED_DELETE = (type: string, name: string) =>
        `Metadata item '${type}/${name}' is provided by a managed package and is sealed against removal: `
        + 'its type takes no environment overlay (allowEnvironmentOverlay=false), and OS_METADATA_WRITABLE does not open '
        + 'a managed item. See docs/adr/0131-total-organization-ownership-no-null-organization-id.md.';

    for (const environmentId of [undefined, 'env_1']) {
        for (const operation of ['save', 'delete'] as const) {
            // [#28412, ADR-0146 D9 item 1] The SAVE names the declaration from
            // the base's paired `.custom` in place of the clone: a clone is a
            // second flow beside the base, and both run. The removal keeps
            // the row's prescription.
            it(`a packaged flow's ${operation} refusal names ${operation === 'save' ? 'the declaration' : 'clone'} and the switch, cites ADR-0126, and names no hatch `
                + `(${environmentId ? 'environment' : 'host-config'} kernel)`, () => {
                const refusal: any = protocolOn(environmentId)
                    .packagedBaseRefusal({ type: 'flow', name: 'pkg_flow', operation });
                expect(shape(refusal)).toEqual({ code: 'NOT_OVERRIDABLE', status: 403 });
                const message = String(refusal.message);
                expect(message.startsWith("Metadata item 'flow/pkg_flow' is provided by a managed package")).toBe(true);
                if (operation === 'save') {
                    expect(message).toContain(`Declare an override from '${PACKAGE_ID}.custom'`);
                    expect(message).not.toContain(CLONE);
                } else {
                    expect(message).toContain(CLONE);
                }
                expect(message).toContain(TOGGLE);
                expect(message).toContain(ADR_0126);
                expect(message).not.toContain('OS_METADATA_WRITABLE');
                expect(message).not.toContain('redeploy');
                expect(message).not.toContain('0005-metadata-customization-overlay');
                // The REST door truncates a client message at 500 characters;
                // the whole sentence, ADR citation included, must arrive.
                expect(message.length).toBeLessThan(500);
            });
        }
    }

    it('the regime is read on the canonical type — a plural spelling gets the same sentence', () => {
        const p = protocolOn(undefined);
        const plural: any = p.packagedBaseRefusal({ type: 'flows', name: 'pkg_flow', operation: 'save' });
        const singular: any = p.packagedBaseRefusal({ type: 'flow', name: 'pkg_flow', operation: 'save' });
        expect(plural.message).toBe(singular.message);
    });

    it('the /meta doors throw the same regime sentence the value carries (one emitter)', async () => {
        const p = protocolOn('env_1');
        const thrownBy = (run: Promise<unknown>) => run.then(() => undefined, (e: any) => e);
        const save: any = await thrownBy(p.saveMetaItem({ type: 'flow', name: 'pkg_flow', item: { name: 'pkg_flow', label: 'x' } }));
        const del: any = await thrownBy(p.deleteMetaItem({ type: 'flow', name: 'pkg_flow' }));
        // [#28412] The save names the declaration in place of the clone.
        expect(save?.message).toContain(`Declare an override from '${PACKAGE_ID}.custom'`);
        expect(save?.message).toBe(p.packagedBaseRefusal({ type: 'flow', name: 'pkg_flow', operation: 'save' })?.message);
        expect(del?.message).toContain(TOGGLE);
    });

    it('control: a type with no declared regime (`page`) reads the managed seal', () => {
        const p = protocolOn('env_1');
        const refusal: any = p.packagedBaseRefusal({ type: 'page', name: 'pkg_page', operation: 'save' });
        expect(shape(refusal)).toEqual({ code: 'NOT_OVERRIDABLE', status: 403 });
        // [ADR-0146 D2] …and, on a type a declared override can replace, names
        // the two fixes: declare from the base's paired `.custom`, or rename.
        expect(refusal.message).toBe(
            `${SEALED_SAVE('page', 'pkg_page')} To change it, declare an override from '${PACKAGE_ID}.custom' `
            + `(overrides: { package: '${PACKAGE_ID}', basedOn }), or rename the item.`,
        );
        // It never names the hatch as a remedy.
        expect(refusal.message).not.toMatch(/set OS_METADATA_WRITABLE|may set OS_METADATA_WRITABLE/);
    });

    it('a regime-less type\'s removal reads the managed seal too (`object`, no overlay merge at read)', () => {
        // `page` merges its overlay at read, so its removal is the #6960
        // carve-out and never refused; `object` is refused, and reads the seal.
        const registry = { getArtifactItem: (type: string, name: string) => (type === 'object' ? shipped(name) : undefined) };
        const p = new ObjectStackProtocolImplementation({ registry } as never, () => new Map(), 'env_1');
        const del: any = p.packagedBaseRefusal({ type: 'object', name: 'pkg_object', operation: 'delete' });
        expect(shape(del)).toEqual({ code: 'NOT_OVERRIDABLE', status: 403 });
        expect(del.message).toBe(SEALED_DELETE('object', 'pkg_object'));
    });
});

/**
 * [#20910, ADR-0126 §2 / §3] ONE regime, PER-TYPE routes: each Regime C type's
 * refusal is built from its own row, and names only the primitives that type
 * has — on save AND on removal.
 */
describe('packagedBaseRefusal — each Regime C type names its OWN sanctioned path', () => {
    const ADR_0126 = 'docs/adr/0126-packaged-metadata-customization-model.md';
    const OPERATOR_ONLY = 'operator-only where one install serves several organizations';

    /**
     * The opening sentence every Regime C refusal shares — the regime's shape,
     * not the type's. [ADR-0131 D6] It names the managed package.
     */
    const LOCKED = (type: string, name: string, operation: 'save' | 'delete') =>
        `Metadata item '${type}/${name}' is provided by a managed package and is sealed `
        + (operation === 'delete' ? 'against removal.' : 'against in-place edits.');

    const refusal = (
        type: string, name: string, operation: 'save' | 'delete', environmentId: string | undefined = 'env_1',
    ): any => protocolOn(environmentId).packagedBaseRefusal({ type, name, operation });
    /** The same verdict on a host-config kernel (no environment id) — not the default parameter. */
    const refusalOnHostConfig = (type: string, name: string, operation: 'save' | 'delete'): any =>
        protocolOn(undefined).packagedBaseRefusal({ type, name, operation });
    const refusalOn = (environmentId: string | undefined, type: string, name: string, operation: 'save' | 'delete') =>
        (environmentId === undefined ? refusalOnHostConfig(type, name, operation) : refusal(type, name, operation, environmentId));

    /** What every Regime C refusal owes, whatever the type: the lock, the ADR, no hatch, no redeploy. */
    const expectRegimeC = (r: any, type: string, name: string, operation: 'save' | 'delete') => {
        expect(shape(r)).toEqual({ code: 'NOT_OVERRIDABLE', status: 403 });
        const message = String(r.message);
        expect(message.startsWith(`${LOCKED(type, name, operation)} `)).toBe(true);
        expect(message.endsWith(`See ${ADR_0126}.`)).toBe(true);
        expect(message).not.toContain('OS_METADATA_WRITABLE');
        expect(message).not.toContain('redeploy');
        expect(message).not.toContain('0005-metadata-customization-overlay');
        return message;
    };

    it('`flow` — the sentence, spelled out literally, on save and on removal', () => {
        // Spelled out literally, NOT through the builder: the builder cannot
        // move a byte of the flow sentence without this pin seeing it.
        // [ADR-0131 D6] The opener names the managed package and the seal.
        // [#28412, ADR-0146 D9 item 1] The save names the declaration from the
        // base's paired `.custom` (or a rename) in place of the clone.
        expect(refusal('flow', 'pkg_flow', 'save').message).toBe(
            "Metadata item 'flow/pkg_flow' is provided by a managed package and is sealed "
            + "against in-place edits. Declare an override from 'com.example.pkg.custom' or rename it to customize it, "
            + 'or switch it off (POST /api/v1/automation/:name/toggle, body {enabled: false}; '
            + 'operator-only where one install serves several organizations). '
            + 'See docs/adr/0126-packaged-metadata-customization-model.md.',
        );
        expect(refusal('flow', 'pkg_flow', 'delete').message).toBe(
            "Metadata item 'flow/pkg_flow' is provided by a managed package and is sealed "
            + 'against removal. Clone it under a new name to customize it (POST /api/v1/automation/:name/clone, '
            + 'body {name, label}), or switch it off (POST /api/v1/automation/:name/toggle, body {enabled: false}; '
            + 'operator-only where one install serves several organizations). '
            + 'See docs/adr/0126-packaged-metadata-customization-model.md.',
        );
    });

    for (const environmentId of [undefined, 'env_1']) {
        for (const operation of ['save', 'delete'] as const) {
            it(`\`action\` — ${operation} names the activation switch and no clone `
                + `(${environmentId ? 'environment' : 'host-config'} kernel)`, () => {
                const message = expectRegimeC(refusalOn(environmentId, 'action', 'pkg_action', operation), 'action', 'pkg_action', operation);
                // [#30065] The save names the declaration from the base's pair
                // first (ADR-0146 D9 `action`), then the switch; the removal
                // keeps the row's prescription.
                expect(message).toContain(
                    `${operation === 'save' ? 'switch' : 'Switch'} it off (POST /api/v1/actions/_activation/:object_or_global/:action, `
                    + `body {enabled: false}; ${OPERATOR_ONLY}).`,
                );
                if (operation === 'save') expect(message).toContain("Declare an override from 'com.example.pkg.custom' or rename it");
                // No clone is chartered for an action (ADR-0126 §8 item 2): none is advertised.
                expect(message.toLowerCase()).not.toContain('clone');
                expect(message).not.toContain('/automation/');
            });
        }

        it(`\`permission\` — save names its clone and no switch (${environmentId ? 'environment' : 'host-config'} kernel)`, () => {
            const message = expectRegimeC(refusalOn(environmentId, 'permission', 'pkg_perm', 'save'), 'permission', 'pkg_perm', 'save');
            // The clone route's spelling moved with C3 stage 8 (the retired
            // object's data route → the catalog's clone door); the sentence did not.
            expect(message).toContain('Clone it under a new name to customize it (the "Save as new" action on the permission set, or POST /api/v1/');
            expect(message).toContain(' with a new name).');
            expect(message.toLowerCase()).not.toContain('switch it off');
            expect(message).not.toContain('_activation');
            expect(message).not.toContain('/automation/');
        });
    }

    it('`permission` removal stays the #6960 carve-out — the row adds no refusal where there was none', () => {
        // `permission` merges its overlay at read (`supportsOverlay: true`), so
        // removing its overlay row is repair, never refused on this ground.
        expect(refusal('permission', 'pkg_perm', 'delete')).toBeNull();
        expect(refusalOnHostConfig('permission', 'pkg_perm', 'delete')).toBeNull();
    });

    it('the /meta doors throw the row\'s sentence for an action, on save and on removal (one emitter)', async () => {
        const p = protocolOn('env_1');
        const thrownBy = (run: Promise<unknown>) => run.then(() => undefined, (e: any) => e);
        const save: any = await thrownBy(p.saveMetaItem({ type: 'action', name: 'pkg_action', item: { name: 'pkg_action', label: 'x' } }));
        const del: any = await thrownBy(p.deleteMetaItem({ type: 'action', name: 'pkg_action' }));
        expect({ ...shape(save), message: save?.message }).toEqual({
            ...shape(refusal('action', 'pkg_action', 'save')), message: refusal('action', 'pkg_action', 'save').message,
        });
        expect({ ...shape(del), message: del?.message }).toEqual({
            ...shape(refusal('action', 'pkg_action', 'delete')), message: refusal('action', 'pkg_action', 'delete').message,
        });
    });

    it('a save NAMING the read-only base takes the named-base ITEM_LOCKED limb — same row, no hatch (both kernel shapes)', () => {
        // [#20910] The limb's emitter is `SysMetadataRepository.readOnlyBaseOverrideError`,
        // reached through the package door; with the hatch closed it speaks
        // for the row too. A booted code package is read-only (`manifests`).
        for (const environmentId of [undefined, 'env_1']) {
            const registry = { getArtifactItem: (type: string, name: string) => ARTIFACTS.get(type)?.get(name) };
            const p = new ObjectStackProtocolImplementation(
                { registry, manifests: new Map([[PACKAGE_ID, {}]]) } as never, () => new Map(), environmentId,
            );
            for (const [type, name, path] of [
                ['flow', 'pkg_flow', 'POST /api/v1/automation/:name/clone'],
                ['action', 'pkg_action', 'POST /api/v1/actions/_activation/:object_or_global/:action'],
                ['permission', 'pkg_perm', 'the "Save as new" action on the permission set, or POST /api/v1/'],
            ] as const) {
                const r: any = p.packagedBaseRefusal({ type, name, operation: 'save', packageId: PACKAGE_ID });
                expect({ code: r?.code, status: r?.status, lockSource: r?.lockSource, packageId: r?.packageId }, type)
                    .toEqual({ code: 'ITEM_LOCKED', status: 403, lockSource: 'package', packageId: PACKAGE_ID });
                const message = String(r.message);
                expect(message.startsWith(
                    `Cannot overlay '${type}' in package '${PACKAGE_ID}': that package is read-only, and its packaged base `
                    + 'is locked against in-place edits. ',
                ), type).toBe(true);
                expect(message, type).toContain(path);
                expect(message, type).not.toContain('OS_METADATA_WRITABLE');
                expect(message.endsWith(`See ${ADR_0126}.`), type).toBe(true);
            }
        }
    });

    // [#43449, ADR-0168 D3.3] An installed app's set has two paths: the clone,
    // and the in-place adjustment Setup writes. Both doors read the row.
    it('`permission` also names the in-place adjustment in Setup, after the clone', () => {
        const ADJUST = "with a new name). An installed app's set can also be adjusted in place, in Setup. See ";
        expect(refusal('permission', 'pkg_perm', 'save').message).toContain(ADJUST);
        const registry = { getArtifactItem: (type: string, name: string) => ARTIFACTS.get(type)?.get(name) };
        const p = new ObjectStackProtocolImplementation(
            { registry, manifests: new Map([[PACKAGE_ID, {}]]) } as never, () => new Map(), 'env_1',
        );
        const named: any = p.packagedBaseRefusal({ type: 'permission', name: 'pkg_perm', operation: 'save', packageId: PACKAGE_ID });
        expect(named?.code).toBe('ITEM_LOCKED');
        expect(named?.message).toContain(ADJUST);
    });

    it('every row arrives whole through the REST door\'s 500-character bound for an 88-character name', () => {
        // `truncateClientMessage` (packages/rest/src/error-response.ts) keeps a
        // message only while it is SHORTER than 500 characters; past that the
        // tail — where the routes and the ADR citation sit — is cut.
        const longName = `pkg_${'x'.repeat(84)}`;
        expect(longName).toHaveLength(88);
        const registry = {
            getArtifactItem: (type: string, name: string) =>
                (['flow', 'action', 'permission'].includes(type) && name === longName ? shipped(name) : undefined),
        };
        const p = new ObjectStackProtocolImplementation({ registry } as never, () => new Map(), 'env_1');
        for (const [type, operation] of [
            ['flow', 'save'], ['flow', 'delete'], ['action', 'save'], ['action', 'delete'], ['permission', 'save'],
        ] as const) {
            const message = String((p.packagedBaseRefusal({ type, name: longName, operation }) as any).message);
            expect(message.length, `${type} ${operation}`).toBeLessThan(500);
            expect(message.endsWith(`See ${ADR_0126}.`), `${type} ${operation}`).toBe(true);
        }
    });
});

// ─────────────────────────────────────────────────────────────────────────
// ADR-0146 D2 (ruling A on #28390) — the override write gate, at publish.
// ─────────────────────────────────────────────────────────────────────────

/**
 * The override write gate: only the base's paired `<base>.custom` declares an
 * override. Inside a base's dependency closure, a dependent's item that bears
 * a base item's name is refused unless it is the pair's declared override; a
 * dependent that carries `overrides` is refused; a declaration naming a
 * package outside the closure, or a package that ships no such item, is
 * refused; and `overrides` on a type with no override channel is refused by
 * name. Each refusal is `403 NOT_OVERRIDABLE` (the code the sealed write
 * already answers) with its own sentence.
 *
 * Harness: the real save and promotion paths over a stub engine whose
 * registry ships the base's artifacts (`_packageId` stamped, as
 * `SchemaRegistry.getArtifactItem` stamps a code package's) and serves each
 * package's manifest for the closure walk.
 */
describe('the override write gate — only the base\'s paired .custom declares an override (ADR-0146 D2)', () => {
    const BASE = 'com.acme.crm';
    const PAIR = 'com.acme.crm.custom';
    const PARTNER = 'com.acme.partner';
    const OTHER_PAIR = 'com.zeta.custom';
    const UNRELATED = 'com.other';
    // [#28576] The base and its pair declare the namespaces the ensure door
    // reads, so the pair can be ensured and the package-less write the close
    // judges is one `os migrate packageless-overlays` could move.
    const MANIFESTS: Record<string, { dependencies: Record<string, string>; version: string; namespace?: string }> = {
        [BASE]: { dependencies: {}, version: '3.2.0', namespace: 'acme' },
        [PAIR]: { dependencies: { [BASE]: '^3' }, version: '0.1.0', namespace: 'acme_custom' },
        [PARTNER]: { dependencies: { [BASE]: '^3' }, version: '1.0.0' },
        // A pair of ANOTHER base that also depends on this one: the former
        // "second declarer" — not the base's pair, so it may not declare.
        [OTHER_PAIR]: { dependencies: { [BASE]: '^3', 'com.zeta': '^1' }, version: '0.1.0' },
        'com.zeta': { dependencies: {}, version: '1.0.0' },
        [UNRELATED]: { dependencies: {}, version: '1.0.0' },
        // The pair of the unrelated package, installed without declaring its base.
        [`${UNRELATED}.custom`]: { dependencies: {}, version: '0.1.0' },
    };
    /** What the base ships: an overlay type, a sealed type, a flow, an action, a permission set, an object. */
    const BASE_ITEMS: Array<{ type: string; name: string }> = [
        { type: 'view', name: 'task.crm_list' },
        { type: 'dashboard', name: 'crm_board' },
        { type: 'page', name: 'crm_home' },
        { type: 'flow', name: 'crm_flow' },
        { type: 'action', name: 'crm_action' },
        { type: 'permission', name: 'crm_perm' },
        { type: 'object', name: 'crm_account' },
    ];
    // [#30065] The base's action carries the gates that decide who may run
    // it, which a declared override may keep or tighten and never widen.
    const BASE_ACTION_GATES = { requiredPermissions: ['crm_admin'], ai: { exposed: false, requiresConfirmation: true } };
    const artifact = (type: string, name: string) =>
        BASE_ITEMS.some((i) => i.type === type && i.name === name)
            // [ADR-0109 M2 publish half] The base's action runs headlessly (a
            // script with a handler), so a tool record may bind it.
            ? { name, label: name, _packageId: BASE, _provenance: 'package', ...(type === 'action' ? { type: 'script', target: 'crm_action_handler', ...BASE_ACTION_GATES } : {}) }
            : undefined;

    interface GateRow { type: string; name: string; package_id: string | null; state: string; metadata: string; id?: string }
    const keyOf = (w: Record<string, unknown>) =>
        `${w.type}|${w.name}|${w.state ?? 'active'}|${w.package_id ?? '__nopkg__'}`;
    const matches = (r: GateRow, where: Record<string, unknown>): boolean => Object.entries(where).every(([k, v]) => {
        if (v === undefined) return true;
        if (k === '$or') return (v as Array<Record<string, unknown>>).some((c) => matches(r, c));
        if (v !== null && typeof v === 'object' && Array.isArray((v as { $in?: unknown }).$in)) {
            return (v as { $in: unknown[] }).$in.includes((r as unknown as Record<string, unknown>)[k]);
        }
        return (r as unknown as Record<string, unknown>)[k] === v;
    });

    function gateProtocol() {
        const rows = new Map<string, GateRow>();
        let nextId = 0;
        const findRow = (w: Record<string, unknown>) => {
            if (w.id !== undefined) {
                for (const [k, r] of rows) if (r.id === w.id) return { key: k, row: r };
                return null;
            }
            if (w.package_id !== undefined) {
                const r = rows.get(keyOf(w));
                if (r) return { key: keyOf(w), row: r };
            }
            for (const [k, r] of rows) if (matches(r, w)) return { key: k, row: r };
            return null;
        };
        const packageRecord = (id: string) =>
            (MANIFESTS[id] ? { manifest: { id, ...MANIFESTS[id] } } : undefined);
        const engine: any = {
            // A booted code package is read-only (`isWritablePackage` reads `manifests` first).
            manifests: new Map([[BASE, {}]]),
            async findOne(table: string, opts: { where: Record<string, unknown> }) {
                assertEngineFindOnePredicate(table, opts);
                if (table !== 'sys_metadata') return null;
                return findRow(opts.where)?.row ?? null;
            },
            async find(table: string, opts?: { where?: Record<string, unknown>; limit?: number }) {
                if (table !== 'sys_metadata') return [];
                const hits = Array.from(rows.values()).filter((r) => matches(r, opts?.where ?? {}));
                return typeof opts?.limit === 'number' ? hits.slice(0, opts.limit) : hits;
            },
            async insert(table: string, data: Record<string, unknown>) {
                if (table !== 'sys_metadata') return { id: 'side_effect_skip' };
                nextId += 1;
                const row = { ...(data as unknown as GateRow), id: `r_${nextId}` };
                rows.set(keyOf(data), row);
                return { id: row.id };
            },
            async update(_t: string, data: Record<string, unknown>, opts: { where: Record<string, unknown> }) {
                assertEngineUpdateDispatch(data, opts);
                const found = findRow(opts.where);
                if (!found) return { id: null };
                const merged = { ...found.row, ...(data as unknown as GateRow) };
                rows.delete(found.key);
                rows.set(keyOf(merged), merged);
                return { id: found.row.id };
            },
            async delete(_t: string, opts: { where: Record<string, unknown> }) {
                assertEngineDeleteDispatch(opts);
                const found = findRow(opts.where);
                if (!found) return { deleted: 0 };
                rows.delete(found.key);
                return { deleted: 1 };
            },
            async transaction<T>(cb: (ctx: unknown, info: { owned: boolean }) => Promise<T>): Promise<T> {
                return cb(undefined, { owned: true });
            },
            async syncObjectSchema() { return true; },
            registry: {
                registerItem: () => {},
                registerObject: () => {},
                unregisterItem: () => {},
                listItems: (type: string) => (type === 'object'
                    ? [{ name: 'task', fields: { name: { type: 'text' }, title: { type: 'text' } } },
                        { ...artifact('object', 'crm_account'), fields: { name: { type: 'text' } } }]
                    : BASE_ITEMS.filter((i) => i.type === type).map((i) => artifact(i.type, i.name))),
                getItem: () => undefined,
                getObject: () => undefined,
                getPackage: packageRecord,
                getAllPackages: () => Object.keys(MANIFESTS).map(packageRecord),
                isPackageDisabled: () => false,
                getArtifactItem: (type: string, name: string) => artifact(type, name),
            },
        };
        const protocol = new ObjectStackProtocolImplementation(engine, () => new Map(), 'env_1') as any;
        /** Store a draft as one saved before this gate existed would sit. */
        const seedDraft = (type: string, name: string, packageId: string, body: Record<string, unknown>) => {
            nextId += 1;
            const row: GateRow = { type, name, package_id: packageId, state: 'draft', metadata: JSON.stringify(body), id: `r_${nextId}` };
            rows.set(keyOf(row as unknown as Record<string, unknown>), row);
        };
        const stored = () => Array.from(rows.values())
            .map((r) => ({ type: r.type, name: r.name, package_id: r.package_id, state: r.state }));
        return { protocol, rows, stored, seedDraft };
    }

    const DECLARATION = { package: BASE, basedOn: '3.2.0' };
    const BODIES: Record<string, (name: string) => Record<string, unknown>> = {
        view: (name) => ({ name, label: 'List', object: 'task', viewKind: 'list', columns: [{ field: 'title', label: 'Title' }] }),
        dashboard: (name) => ({ name, label: 'Board', widgets: [] }),
        page: (name) => ({ name, label: 'Home', object: 'task', type: 'list', kind: 'full', regions: [] }),
        // [#32289] A start node: the live save gate refuses a flow with none (`flow-start-node-missing`).
        flow: (name) => ({ name, label: 'Flow', type: 'autolaunched', nodes: [{ id: 'start', type: 'start', label: 'Start' }], edges: [] }),
        action: (name) => ({ name, label: 'Action', type: 'script', body: { language: 'js', source: 'return { success: true };' } }),
        permission: (name) => ({ name, label: 'Perm', objects: {} }),
        object: (name) => ({ name, label: 'Account', pluralLabel: 'Accounts', fields: {}, sharingModel: 'private' }),
    };
    const body = (type: string, name: string, declared = false, declaration: Record<string, unknown> = DECLARATION) =>
        ({ ...BODIES[type](name), ...(declared ? { overrides: { ...declaration } } : {}) });
    const thrown = (run: Promise<unknown>) => run.then(() => undefined, (e: any) => e);
    const REFUSED = { code: 'NOT_OVERRIDABLE', status: 403 };

    // ── (a) an undeclared same name inside the closure ──────────────────────

    for (const [type, name] of [['view', 'task.crm_list'], ['dashboard', 'crm_board']] as const) {
        it(`a partner's undeclared same-named ${type} is refused — rename (the #28238 shape: today 200)`, async () => {
            const { protocol, stored } = gateProtocol();
            const e = await thrown(protocol.saveMetaItem({ type, name, packageId: PARTNER, item: body(type, name) }));
            expect(shape(e)).toEqual(REFUSED);
            expect(String(e.message)).toContain(`'${type}/${name}'`);
            expect(String(e.message)).toContain(BASE);
            expect(String(e.message)).toMatch(/Rename the item/);
            expect(String(e.message)).not.toMatch(/declare/i);
            expect(stored()).toEqual([]);
        });

        it(`the pair's undeclared same-named ${type} is refused — declare or rename`, async () => {
            const { protocol, stored } = gateProtocol();
            const e = await thrown(protocol.saveMetaItem({ type, name, packageId: PAIR, item: body(type, name) }));
            expect(shape(e)).toEqual(REFUSED);
            expect(String(e.message)).toContain(`overrides: { package: '${BASE}'`);
            expect(String(e.message)).toMatch(/or rename the item/);
            expect(stored()).toEqual([]);
        });
    }

    it('an undeclared same name is refused on a draft save too, and nothing is stored', async () => {
        const { protocol, stored } = gateProtocol();
        const e = await thrown(protocol.saveMetaItem({
            type: 'view', name: 'task.crm_list', packageId: PARTNER, item: body('view', 'task.crm_list'), mode: 'draft',
        }));
        expect(shape(e)).toEqual(REFUSED);
        expect(stored()).toEqual([]);
    });

    it('control: outside the closure a same name coexists — an unrelated package keeps its own view', async () => {
        const { protocol, stored } = gateProtocol();
        await protocol.saveMetaItem({ type: 'view', name: 'task.crm_list', packageId: UNRELATED, item: body('view', 'task.crm_list') });
        expect(stored()).toEqual([{ type: 'view', name: 'task.crm_list', package_id: UNRELATED, state: 'active' }]);
    });

    it('[#28576, ADR-0146 D11] a package-less save is not this gate\'s question: the close refuses it first, naming the pair, and nothing is stored', async () => {
        const { protocol, stored } = gateProtocol();
        const e = await thrown(protocol.saveMetaItem({ type: 'view', name: 'task.crm_list', item: body('view', 'task.crm_list') }));
        expect(shape(e)).toEqual({ code: 'NOT_OVERRIDABLE', status: 403 });
        expect(String((e as Error).message)).toContain(`'${PAIR}' (?package=${PAIR})`);
        expect(String((e as Error).message)).toContain('os migrate packageless-overlays');
        expect(stored()).toEqual([]);
    });

    // ── the admit ────────────────────────────────────────────────────────────

    for (const [type, name] of [['view', 'task.crm_list'], ['dashboard', 'crm_board'], ['page', 'crm_home']] as const) {
        it(`the pair's declared override of a ${type} is admitted and stored with its declaration`, async () => {
            const { protocol, rows, stored } = gateProtocol();
            await protocol.saveMetaItem({ type, name, packageId: PAIR, item: body(type, name, true) });
            expect(stored()).toEqual([{ type, name, package_id: PAIR, state: 'active' }]);
            const row = Array.from(rows.values())[0];
            expect(JSON.parse(row.metadata).overrides).toEqual(DECLARATION);
        });
    }

    // ── (b) `overrides` on a package that is not the base's pair ────────────

    for (const pkg of [PARTNER, OTHER_PAIR]) {
        it(`${pkg === PARTNER ? 'a partner' : 'another base\'s pair'} that carries \`overrides\` is refused — only the pair declares`, async () => {
            const { protocol, stored } = gateProtocol();
            const e = await thrown(protocol.saveMetaItem({
                type: 'view', name: 'task.crm_list', packageId: pkg, item: body('view', 'task.crm_list', true),
            }));
            expect(shape(e)).toEqual(REFUSED);
            expect(String(e.message)).toContain(`only '${PAIR}' may declare`);
            expect(stored()).toEqual([]);
        });
    }

    it('the second declarer: after the pair declared, a partner declaring the same item is refused', async () => {
        const { protocol, stored } = gateProtocol();
        await protocol.saveMetaItem({ type: 'view', name: 'task.crm_list', packageId: PAIR, item: body('view', 'task.crm_list', true) });
        const e = await thrown(protocol.saveMetaItem({
            type: 'view', name: 'task.crm_list', packageId: PARTNER, item: body('view', 'task.crm_list', true),
        }));
        expect(shape(e)).toEqual(REFUSED);
        expect(stored()).toEqual([{ type: 'view', name: 'task.crm_list', package_id: PAIR, state: 'active' }]);
    });

    // ── (c) a declaration naming the wrong package ──────────────────────────

    it('a declaration naming a package outside the closure is refused — declare a dependency', async () => {
        const { protocol, stored } = gateProtocol();
        const e = await thrown(protocol.saveMetaItem({
            type: 'view', name: 'task.crm_list', packageId: `${UNRELATED}.custom`,
            item: body('view', 'task.crm_list', true, { package: UNRELATED, basedOn: '1.0.0' }),
        }));
        expect(shape(e)).toEqual(REFUSED);
        expect(String(e.message)).toMatch(/Declare a dependency on/);
        expect(stored()).toEqual([]);
    });

    it('a declaration naming a base that ships no such item is refused', async () => {
        const { protocol, stored } = gateProtocol();
        const e = await thrown(protocol.saveMetaItem({
            type: 'view', name: 'task.novel', packageId: PAIR, item: body('view', 'task.novel', true),
        }));
        expect(shape(e)).toEqual(REFUSED);
        expect(String(e.message)).toContain(`ships no view named 'task.novel'`);
        expect(stored()).toEqual([]);
    });

    // ── (d) an excluded type, (e) an object, flow and action ────────────────

    it('`overrides` on a permission set is refused — Save as new (ADR-0146 D6)', async () => {
        const { protocol, stored } = gateProtocol();
        const e = await thrown(protocol.saveMetaItem({ type: 'permission', name: 'crm_perm', packageId: PAIR, item: body('permission', 'crm_perm', true) }));
        expect(shape(e)).toEqual(REFUSED);
        expect(String(e.message)).toMatch(/takes no override/);
        expect(String(e.message)).toMatch(/"Save as new"/);
        expect(stored()).toEqual([]);
    });

    it('`overrides` on an object is refused — extend it (ADR-0146 D10)', async () => {
        const { protocol, stored } = gateProtocol();
        const e = await thrown(protocol.saveMetaItem({ type: 'object', name: 'crm_account', packageId: PAIR, item: body('object', 'crm_account', true) }));
        expect(shape(e)).toEqual(REFUSED);
        expect(String(e.message)).toMatch(/extended, never replaced/);
        expect(String(e.message)).toContain('objectExtensions');
        expect(stored()).toEqual([]);
    });

    // ── [#43449] the types changed by a difference item: `object`, `position` ──

    /** Saves naming the read-only base, in both modes: one refusal each. */
    const namedBaseRefusals = async (type: string, name: string, item: Record<string, unknown>) => {
        const out: any[] = [];
        for (const mode of ['draft', 'publish'] as const) {
            const { protocol, stored } = gateProtocol();
            out.push(await thrown(protocol.saveMetaItem({ type, name, packageId: BASE, item, mode })));
            expect(stored()).toEqual([]);
        }
        return out;
    };
    const LOCKED_ENVELOPE = { code: 'ITEM_LOCKED', status: 403, lockSource: 'package', packageId: BASE, docs: 'docs/adr/0010-metadata-protection-model.md' };
    const envelope = (e: any) => ({ code: e?.code, status: e?.status, lockSource: e?.lockSource, packageId: e?.packageId, docs: e?.docs });

    it('a save of an installed app\'s `object` in place is told the extension, never the source artifact', async () => {
        for (const e of await namedBaseRefusals('object', 'crm_account', body('object', 'crm_account'))) {
            expect(envelope(e)).toEqual(LOCKED_ENVELOPE);
            expect(e.message).toBe(
                `Cannot overlay 'object' in package '${BASE}': that package is read-only, and its packaged base is locked `
                + 'against in-place edits. To add fields or validation rules (names ending in `__c`) to an installed app\'s '
                + 'object, or relabel it, save an `object_extension` under its name in the app\'s paired `.custom` package '
                + '(PUT /api/v1/meta/object_extension/:name, body {extend, fields}). Kernel objects take none. '
                + 'See docs/adr/0126-packaged-metadata-customization-model.md.',
            );
        }
    });

    it('a save of an installed app\'s `position` in place is told the Setup adjustment, never the source artifact', () => {
        const registry = { getArtifactItem: (type: string, name: string) => (type === 'position' ? shipped(name) : undefined) };
        const p = new ObjectStackProtocolImplementation(
            { registry, manifests: new Map([[BASE, {}]]) } as never, () => new Map(), undefined,
        );
        const e: any = p.packagedBaseRefusal({ type: 'position', name: 'crm_rep', operation: 'save', packageId: BASE });
        expect(envelope(e)).toEqual(LOCKED_ENVELOPE);
        expect(e.message).toContain('adjust the position in Setup (PUT /api/v1/security/positions/:name/adjustment, body {addSets, removeSets}).');
        expect(e.message).not.toMatch(/redeploy|source artifact|OS_METADATA_WRITABLE/);
    });

    it('both sentences arrive whole through the REST door\'s 500-character bound for a 60-character package id', () => {
        const longId = `com.example.${'x'.repeat(48)}`;
        expect(longId).toHaveLength(60);
        const registry = { getArtifactItem: (_type: string, name: string) => shipped(name) };
        const p = new ObjectStackProtocolImplementation(
            { registry, manifests: new Map([[longId, {}]]) } as never, () => new Map(), 'env_1',
        );
        for (const type of ['object', 'position']) {
            const e: any = p.packagedBaseRefusal({ type, name: 'held', operation: 'save', packageId: longId });
            expect(e?.code, type).toBe('ITEM_LOCKED');
            expect(String(e.message).length, type).toBeLessThan(500);
        }
    });

    it('following the `object` sentence saves an `object_extension` draft in the pair', async () => {
        const { protocol, rows, stored } = gateProtocol();
        const refused = await thrown(protocol.saveMetaItem({
            type: 'object', name: 'crm_account', packageId: BASE, mode: 'draft',
            item: { ...body('object', 'crm_account'), fields: { region: { type: 'text', label: 'Region' } } },
        }));
        // The two names the sentence gives are the ones the save below uses:
        // the item type and its route, under the refused item's own name.
        const type = /PUT \/api\/v1\/meta\/(\w+)\/:name/.exec(String(refused?.message))?.[1];
        expect(type).toBe('object_extension');

        // The object as the real registry serves it: resolved, with its owner.
        const crmAccount = { ...artifact('object', 'crm_account'), fields: { name: { type: 'text' } } };
        Object.assign(protocol.engine.registry, {
            getObject: (name: string) => (name === 'crm_account' ? crmAccount : undefined),
            getObjectOwner: (name: string) => (name === 'crm_account' ? { packageId: BASE, definition: crmAccount } : undefined),
        });
        const extension = {
            extend: 'crm_account',
            label: 'Client',
            fields: { region__c: { type: 'text', label: 'Region' } },
            validations: [{
                type: 'script', name: 'region_required__c', message: 'Region is required.', severity: 'error',
                condition: 'isBlank(record.region__c)', events: ['insert', 'update'],
            }],
        };
        await protocol.saveMetaItem({ type, name: 'crm_account', packageId: PAIR, mode: 'draft', item: extension });
        expect(stored()).toEqual([{ type: 'object_extension', name: 'crm_account', package_id: PAIR, state: 'draft' }]);
        expect(JSON.parse(Array.from(rows.values())[0].metadata)).toMatchObject({
            extend: 'crm_account', label: 'Client', fields: { region__c: { type: 'text' } },
        });

        // Each clause of the sentence is load-bearing: the same item without
        // the `__c` ending, or into the base itself, is refused.
        const unsuffixed = await thrown(protocol.saveMetaItem({
            type, name: 'crm_account', packageId: PAIR, mode: 'draft',
            item: { extend: 'crm_account', fields: { region: { type: 'text', label: 'Region' } } },
        }));
        expect(shape(unsuffixed)).toEqual({ code: 'VALIDATION_ERROR', status: 400 });
        const intoBase = await thrown(protocol.saveMetaItem({ type, name: 'crm_account', packageId: BASE, mode: 'draft', item: extension }));
        expect(shape(intoBase)).toEqual({ code: 'WRITABLE_PACKAGE_REQUIRED', status: 422 });
        expect(stored()).toHaveLength(1);
    });

    it('control: the package-less write and the removal of a packaged `object` keep the managed seal', async () => {
        const { protocol } = gateProtocol();
        for (const packageId of [undefined, PAIR]) {
            const e = await thrown(protocol.saveMetaItem({ type: 'object', name: 'crm_account', packageId, item: body('object', 'crm_account') }));
            expect(shape(e)).toEqual(REFUSED);
            expect(e.message).toBe("'object/crm_account' is provided by a managed package and is sealed: it cannot be written here. "
                + 'GET /api/v1/meta/object lists the names in use.');
        }
        const del: any = protocol.packagedBaseRefusal({ type: 'object', name: 'crm_account', operation: 'delete' });
        expect(shape(del)).toEqual(REFUSED);
        expect(del.message).not.toContain('object_extension');
    });

    // [#28412, ADR-0146 D9] `flow`'s D9 conditions are delivered (the flow
    // precedence arms the pair's declaration over the loader's body, version
    // pinning landed in #28405), so the same gate admits the pair's declared
    // flow override — refused until this card as "not yet available" — and
    // keeps every other refusal. [#30065] `action` opened after it (below).
    it('the pair\'s declared flow override is admitted at the save door and stored with its declaration (#28412)', async () => {
        const { protocol, rows, stored } = gateProtocol();
        await protocol.saveMetaItem({ type: 'flow', name: 'crm_flow', packageId: PAIR, item: body('flow', 'crm_flow', true) });
        expect(stored()).toEqual([{ type: 'flow', name: 'crm_flow', package_id: PAIR, state: 'active' }]);
        expect(JSON.parse(Array.from(rows.values())[0].metadata).overrides).toEqual(DECLARATION);
    });

    it('publishMetaItem promotes the pair\'s declared flow override draft (#28412)', async () => {
        const { protocol, stored, seedDraft } = gateProtocol();
        seedDraft('flow', 'crm_flow', PAIR, body('flow', 'crm_flow', true));
        await protocol.publishMetaItem({ type: 'flow', name: 'crm_flow', packageId: PAIR });
        expect(stored()).toEqual([{ type: 'flow', name: 'crm_flow', package_id: PAIR, state: 'active' }]);
    });

    it('publishPackageDrafts promotes the pair\'s declared flow override (#28412)', async () => {
        const { protocol, stored, seedDraft } = gateProtocol();
        seedDraft('flow', 'crm_flow', PAIR, body('flow', 'crm_flow', true));
        const res = await protocol.publishPackageDrafts({ packageId: PAIR });
        expect(res.success).toBe(true);
        expect(stored()).toEqual([{ type: 'flow', name: 'crm_flow', package_id: PAIR, state: 'active' }]);
    });

    it('a partner\'s declared flow override is still refused — only the pair declares (#28412)', async () => {
        const { protocol, stored } = gateProtocol();
        const e = await thrown(protocol.saveMetaItem({ type: 'flow', name: 'crm_flow', packageId: PARTNER, item: body('flow', 'crm_flow', true) }));
        expect(shape(e)).toEqual(REFUSED);
        expect(String(e.message)).toContain(`only '${PAIR}' may declare`);
        expect(String(e.message)).not.toMatch(/not yet available/);
        expect(stored()).toEqual([]);
    });

    it('the pair\'s undeclared same-named flow is refused — declare or rename, never clone (#28412)', async () => {
        const { protocol, stored } = gateProtocol();
        const e = await thrown(protocol.saveMetaItem({ type: 'flow', name: 'crm_flow', packageId: PAIR, item: body('flow', 'crm_flow') }));
        expect(shape(e)).toEqual(REFUSED);
        expect(String(e.message)).toMatch(/[Dd]eclare/);
        expect(String(e.message)).not.toMatch(/not yet available/);
        expect(String(e.message).toLowerCase()).not.toContain('clone');
        expect(stored()).toEqual([]);
    });

    // [#30065, ADR-0146 D9 `action`] `action`'s conditions 1–3 are delivered,
    // so the pair's declaration is admitted — as long as it keeps every gate
    // the base's action declares on who may run it (ADR-0066 D4): it may add
    // a required capability, and never drop one, expose the action to agents
    // the base keeps off that surface, or drop the base's confirmation gate.
    const actionBody = (gates: Record<string, unknown>) => ({ ...body('action', 'crm_action', true), ...gates });

    it('the pair\'s declared action override that keeps the base\'s gates is admitted and stored with its declaration (#30065)', async () => {
        const { protocol, rows, stored } = gateProtocol();
        await protocol.saveMetaItem({
            type: 'action', name: 'crm_action', packageId: PAIR,
            item: actionBody({ requiredPermissions: ['crm_admin', 'crm_auditor'], ai: { requiresConfirmation: true } }),
        });
        expect(stored()).toEqual([{ type: 'action', name: 'crm_action', package_id: PAIR, state: 'active' }]);
        expect(JSON.parse(Array.from(rows.values())[0].metadata).overrides).toEqual(DECLARATION);
    });

    for (const [what, gates, clause] of [
        ['drops a required capability', { ai: { requiresConfirmation: true } }, `drops 'crm_admin' from \`requiredPermissions\``],
        ['exposes the action to agents', { requiredPermissions: ['crm_admin'], ai: { exposed: true, description: 'Closes the account and notifies its owner by email.', requiresConfirmation: true } }, 'sets `ai.exposed: true`'],
        ['drops the confirmation gate', { requiredPermissions: ['crm_admin'] }, 'drops `ai.requiresConfirmation: true`'],
    ] as const) {
        it(`the pair's declared action override that ${what} is refused — it widens who may run the action (#30065)`, async () => {
            const { protocol, stored } = gateProtocol();
            const e = await thrown(protocol.saveMetaItem({ type: 'action', name: 'crm_action', packageId: PAIR, item: actionBody(gates) }));
            expect(shape(e)).toEqual(REFUSED);
            expect(String(e.message)).toMatch(/^'action\/crm_action' declares an override of '[^']+' that widens who may run the action: /);
            expect(String(e.message)).toContain(clause);
            expect(stored()).toEqual([]);
        });
    }

    // [ADR-0109 amendment A9 G-a] The exposure refusal stays, and names the
    // customer's one route to AI: the pair's tool record bound to the base's
    // action. The other two clauses are vendor rules the record does not lift,
    // so their refusal names no record.
    it('the exposure refusal points at the pair\'s tool record; the other clauses name none (ADR-0109 A9 G-a)', async () => {
        const exposing = await thrown(gateProtocol().protocol.saveMetaItem({
            type: 'action', name: 'crm_action', packageId: PAIR,
            item: actionBody({ requiredPermissions: ['crm_admin'], ai: { exposed: true, description: 'Closes the account.', requiresConfirmation: true } }),
        }));
        expect(shape(exposing)).toEqual(REFUSED);
        expect(String(exposing.message)).toContain('write a tool record in the paired .custom package');
        expect(String(exposing.message)).toContain("name: 'crm_action' }");
        const dropping = await thrown(gateProtocol().protocol.saveMetaItem({
            type: 'action', name: 'crm_action', packageId: PAIR, item: actionBody({ ai: { requiresConfirmation: true } }),
        }));
        expect(shape(dropping)).toEqual(REFUSED);
        expect(String(dropping.message)).not.toContain('tool record');
    });

    // [ADR-0109 A9 G-f] A pair's tool record publish says what it opens of the base.
    const toolBody = (name: string, binding: Record<string, unknown>) => ({
        name, label: name, description: `Runs ${String(binding.name)}.`, parameters: { type: 'object', properties: {} }, binding,
    });
    const openings = (result: any) => (result.advisories ?? []).filter((a: any) => a.rule === 'tool-record-opens-base-target');

    it('a pair\'s tool record on the base\'s unexposed action publishes with a verdict naming what it opens (G-f)', async () => {
        const result = await gateProtocol().protocol.saveMetaItem({
            type: 'tool', name: 'close_it', packageId: PAIR, item: toolBody('close_it', { type: 'action', name: 'crm_action' }),
        });
        const found = openings(result);
        expect(found, JSON.stringify(result.advisories)).toHaveLength(1);
        expect(found[0]).toMatchObject({ severity: 'warning', path: 'binding' });
        expect(found[0].message).toContain("top-level action 'crm_action'");
        expect(found[0].message).toContain(`'${BASE}'`);
    });

    it('a pair\'s tool record on a base flow names it; one bound to nothing the base holds names nothing (G-f)', async () => {
        const flow = await gateProtocol().protocol.saveMetaItem({
            type: 'tool', name: 'run_flow', packageId: PAIR, item: { ...toolBody('run_flow', { type: 'flow', name: 'crm_flow' }), effect: 'write' },
        });
        expect(openings(flow), JSON.stringify(flow.advisories)).toHaveLength(1);
        expect(openings(flow)[0].message).toContain("flow 'crm_flow'");
        // A flow the pair itself holds (a stored row): its own, so nothing is opened.
        const { protocol } = gateProtocol();
        await protocol.saveMetaItem({ type: 'flow', name: 'pair_only_flow', packageId: PAIR, item: body('flow', 'pair_only_flow') });
        const elsewhere = await protocol.saveMetaItem({
            type: 'tool', name: 'run_other', packageId: PAIR, item: { ...toolBody('run_other', { type: 'flow', name: 'pair_only_flow' }), effect: 'write' },
        });
        expect(openings(elsewhere)).toEqual([]);
    });

    it('the same record written by a package that is not the base\'s pair is refused as out of reach, opening nothing (G-f, A1)', async () => {
        const e = await thrown(gateProtocol().protocol.saveMetaItem({
            type: 'tool', name: 'close_it', packageId: PARTNER, item: toolBody('close_it', { type: 'action', name: 'crm_action' }),
        }));
        expect({ code: e?.code, status: e?.status }).toEqual({ code: 'INVALID_METADATA', status: 422 });
        expect((e?.issues ?? []).map((i: any) => i.rule)).toEqual(['ai-tool-binding-target-out-of-reach']);
    });

    it('publishMetaItem refuses a widening action override draft laid down before the gate (#30065)', async () => {
        const { protocol, stored, seedDraft } = gateProtocol();
        seedDraft('action', 'crm_action', PAIR, actionBody({}));
        const e = await thrown(protocol.publishMetaItem({ type: 'action', name: 'crm_action', packageId: PAIR }));
        expect(shape(e)).toEqual(REFUSED);
        expect(String(e.message)).toContain('widens who may run the action');
        expect(stored()).toEqual([{ type: 'action', name: 'crm_action', package_id: PAIR, state: 'draft' }]);
    });

    // ── the sealed write's sentence ─────────────────────────────────────────

    it('the pair\'s sealed write of an overridable type says declare or rename, not clone; code and status stay', async () => {
        const { protocol } = gateProtocol();
        const e = await thrown(protocol.saveMetaItem({ type: 'page', name: 'crm_home', packageId: PAIR, item: body('page', 'crm_home') }));
        expect(shape(e)).toEqual(REFUSED);
        expect(String(e.message)).toMatch(/ To change it, declare an override from '[^']+' \(overrides: \{ package: '[^']+', basedOn \}\), or rename the item\.$/);
        expect(String(e.message)).toContain(`declare an override from '${PAIR}' (overrides: { package: '${BASE}', basedOn })`);
        expect(String(e.message).toLowerCase()).not.toContain('clone');
        expect(String(e.message).length).toBeLessThan(500);
    });

    it('any other package\'s sealed write of an overridable type says rename only — only the pair declares (#28390 A)', async () => {
        // A non-pair package that declared would meet `declared_outside_pair`,
        // so the sealed sentence never advises it to declare.
        const { protocol } = gateProtocol();
        const e = await thrown(protocol.saveMetaItem({ type: 'page', name: 'crm_home', packageId: UNRELATED, item: body('page', 'crm_home') }));
        expect(shape(e)).toEqual(REFUSED);
        expect(String(e.message).endsWith(` To change it, rename the item: only '${PAIR}' may declare an override of '${BASE}'.`)).toBe(true);
        expect(String(e.message)).not.toContain('declare an override from');
        expect(String(e.message)).not.toMatch(/basedOn/);
        expect(String(e.message).toLowerCase()).not.toContain('clone');
    });

    it('a sealed write naming no package keeps the declare-or-rename advice (the administrator may move it to the pair)', async () => {
        const { protocol } = gateProtocol();
        const e = await thrown(protocol.saveMetaItem({ type: 'page', name: 'crm_home', item: body('page', 'crm_home') }));
        expect(shape(e)).toEqual(REFUSED);
        expect(String(e.message)).toContain(`declare an override from '${PAIR}' (overrides: { package: '${BASE}', basedOn }), or rename the item.`);
    });

    // ── a malformed `overrides` is the schema gate's, not this gate's ───────
    // (should-fix 3 of the contract review on #28554)

    for (const [label, overrides] of [
        ['null', null],
        ['a string', 'com.acme.crm'],
        ['no package', { basedOn: '1.0.0' }],
        ['an empty package', { package: '', basedOn: '1.0.0' }],
        ['no basedOn', { package: 'com.acme.crm' }],
    ] as const) {
        it(`a partner's view whose \`overrides\` is malformed (${label}) is not judged as a declaration: no declared_outside_pair`, async () => {
            const { protocol, stored } = gateProtocol();
            const e = await thrown(protocol.saveMetaItem({
                type: 'view', name: 'partner_own_list', packageId: PARTNER,
                item: { ...body('view', 'partner_own_list'), overrides },
            }));
            // The door's schema gate answers the malformed value (its
            // `INVALID_METADATA` / 422, naming the key); the override gate
            // never answers `403 NOT_OVERRIDABLE` for it.
            expect(shape(e)).toEqual({ code: 'INVALID_METADATA', status: 422 });
            expect(String(e.message)).toMatch(/overrides/);
            expect(String(e.message)).not.toMatch(/carries `overrides`/);
            expect(stored()).toEqual([]);
        });
    }

    // ── the promotion doors: a draft stored before the gate ─────────────────

    it('publishMetaItem refuses a partner\'s undeclared same-named draft, and promotes nothing', async () => {
        const { protocol, stored, seedDraft } = gateProtocol();
        seedDraft('view', 'task.crm_list', PARTNER, body('view', 'task.crm_list'));
        const e = await thrown(protocol.publishMetaItem({ type: 'view', name: 'task.crm_list', packageId: PARTNER }));
        expect(shape(e)).toEqual(REFUSED);
        expect(stored()).toEqual([{ type: 'view', name: 'task.crm_list', package_id: PARTNER, state: 'draft' }]);
    });

    it('publishMetaItem refuses a partner\'s draft that carries `overrides`', async () => {
        const { protocol, stored, seedDraft } = gateProtocol();
        seedDraft('view', 'task.crm_list', PARTNER, body('view', 'task.crm_list', true));
        const e = await thrown(protocol.publishMetaItem({ type: 'view', name: 'task.crm_list', packageId: PARTNER }));
        expect(shape(e)).toEqual(REFUSED);
        expect(String(e.message)).toContain(`only '${PAIR}' may declare`);
        expect(stored()).toEqual([{ type: 'view', name: 'task.crm_list', package_id: PARTNER, state: 'draft' }]);
    });

    it('publishMetaItem promotes the pair\'s declared override of a sealed type', async () => {
        const { protocol, stored, seedDraft } = gateProtocol();
        seedDraft('page', 'crm_home', PAIR, body('page', 'crm_home', true));
        await protocol.publishMetaItem({ type: 'page', name: 'crm_home', packageId: PAIR });
        expect(stored()).toEqual([{ type: 'page', name: 'crm_home', package_id: PAIR, state: 'active' }]);
    });

    it('publishPackageDrafts refuses a partner\'s undeclared same-named draft, and promotes nothing', async () => {
        // The batch answers per item and rolls the whole batch back (ADR-0067
        // D2); this stub's transaction does not roll back, so what is pinned
        // is the refused item: never promoted, named with its code.
        const { protocol, stored, seedDraft } = gateProtocol();
        seedDraft('dashboard', 'partner_board', PARTNER, body('dashboard', 'partner_board'));
        seedDraft('dashboard', 'crm_board', PARTNER, body('dashboard', 'crm_board'));
        const res = await protocol.publishPackageDrafts({ packageId: PARTNER });
        expect(res.success).toBe(false);
        expect(res.failed).toEqual(expect.arrayContaining([
            expect.objectContaining({ type: 'dashboard', name: 'crm_board', code: 'NOT_OVERRIDABLE' }),
        ]));
        expect(stored().filter((r) => r.name === 'crm_board')).toEqual([
            { type: 'dashboard', name: 'crm_board', package_id: PARTNER, state: 'draft' },
        ]);
    });

    it('publishPackageDrafts promotes the pair\'s declared override beside its own new item', async () => {
        const { protocol, stored, seedDraft } = gateProtocol();
        seedDraft('page', 'crm_home', PAIR, body('page', 'crm_home', true));
        seedDraft('dashboard', 'custom_board', PAIR, body('dashboard', 'custom_board'));
        const res = await protocol.publishPackageDrafts({ packageId: PAIR });
        expect(res.success).toBe(true);
        expect(stored().map((r) => `${r.type}/${r.name}:${r.state}`).sort())
            .toEqual(['dashboard/custom_board:active', 'page/crm_home:active']);
    });
});

/**
 * [#30062] A declared override of a type that takes none is told a remedy that
 * works for THAT type, and cites the record that excluded it. Before, every
 * excluded type read "… takes no override (ADR-0146 D6). Remove `overrides` and
 * create your own TYPE under a new name": a `sharing_rule`'s or a `queue`'s
 * create then answered 403 NOT_CREATABLE, a code-only type has no create at
 * all, the D6 citation was the security catalog's for types outside it, and an
 * `api` read "a api".
 *
 * Judged on the pure verdict every door asks (`judgeOverrideWrite`), for every
 * excluded type of the closed classification, so a type classified later is
 * held to the rule the day it lands.
 */
describe('[#30062] each excluded type\'s refusal names a remedy that works for it', () => {
    const BASE_ID = 'com.example.base';
    const PAIR_ID = `${BASE_ID}.custom`;
    const CITATION: Record<string, string> = {
        adr_0146_d6_security_catalog: 'ADR-0146 D6',
        adr_0126_code_only: 'ADR-0146 D6',
        not_package_shipped: 'ADR-0146 D2',
        not_runtime_creatable: 'ADR-0146 D2',
        adr_0126_one_shot: 'ADR-0126 §3',
        setup_owned_connection: 'ADR-0146 D1',
        behavioural_switch_first: 'ADR-0146 D9',
    };
    const creatable = (type: string) => DEFAULT_METADATA_TYPE_REGISTRY.some((e) => e.type === type && e.allowRuntimeCreate === true);
    // The extend-only object and its extension keep their own D10 sentences (pinned above).
    const EXCLUDED = (Object.entries(OVERRIDE_TYPE_CLASSIFICATION) as Array<[string, { disposition: string; basis: string }]>)
        .filter(([, row]) => row.disposition === 'excluded' && row.basis !== 'adr_0146_d10_extended');
    const refusalOf = (type: string): string => {
        const verdict = judgeOverrideWrite(
            { type, name: 'their_item', packageId: PAIR_ID, item: { name: 'their_item', overrides: { package: BASE_ID, basedOn: '1.0.0' } } },
            { dependencies: [BASE_ID], shippers: [BASE_ID], installed: installedManifestsOf(undefined) },
        );
        expect(verdict, type).toMatchObject({ verdict: 'refuse', rule: 'declared_type_not_overridable' });
        return (verdict as { message: string }).message;
    };

    it('enumerates every excluded type of the classification', () => {
        expect(EXCLUDED.length).toBeGreaterThanOrEqual(17);
    });

    for (const [type, row] of EXCLUDED) {
        it(`${type}: cites ${CITATION[row.basis]}, and names a create only where the type has one`, () => {
            const message = refusalOf(type);
            expect(message).toContain(`takes no override (${CITATION[row.basis]})`);
            expect(message).not.toMatch(/\ba [aeiou]/);
            if (creatable(type) && row.basis !== 'setup_owned_connection') {
                expect(message).toContain(`create your own ${type} under a new name`);
            } else {
                expect(message).not.toContain('create your own');
            }
        });
    }

    it('a sharing rule names its organization rule and its switch, a queue its Setup page, a datasource Setup', () => {
        expect(refusalOf('sharing_rule')).toContain('POST /api/v1/sharing/rules');
        expect(refusalOf('sharing_rule')).toContain('/security/_activation/sharing_rule/:name');
        expect(refusalOf('queue')).toContain('in Setup › Queues');
        expect(refusalOf('datasource')).toContain('Setup › Datasources');
        expect(refusalOf('field')).toContain('`object_extension` item saved through');
    });

    it('a code-only type names a new version of the base that ships it', () => {
        for (const type of ['job', 'api', 'picklist', 'assignment_rule']) {
            expect(refusalOf(type), type).toContain(`changes only with a new version of '${BASE_ID}'`);
        }
        expect(refusalOf('api')).toContain('but an api takes no override');
    });

    it('[ADR-0164 D2] a runtime-creatable agent names a create under a new name, not a base version', () => {
        const message = refusalOf('agent');
        expect(message).toContain('an agent takes no override (ADR-0146 D9)');
        expect(message).toContain('create your own agent under a new name');
        expect(message).not.toContain('changes only with a new version');
    });
});
