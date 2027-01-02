// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#39345, ADR-0131 D6, ADR-0146 D3] The boot census
 * `metadata_sealed_overlay_unserved`:
 *
 *  1. a row beside ONE enabled read-only holder of an overridable type names
 *     that holder's paired customization package as where the change belongs
 *     (a declared override), says the row stays at rest, and prescribes no
 *     delete — the delete naming no package is refused while the holder
 *     ships the name (pinned on a booted kernel in
 *     `packages/runtime/src/domains/meta-sealed-leftover-doc-39345.test.ts`);
 *  2. [#39652] a row whose package-less delete `deleteMetaItem` refuses on
 *     the kernel it runs on (`refusesPackagelessRemoval`: a `hook` on both
 *     kernels, a `job` on an environment kernel only) is told it stays at rest
 *     with no delete prescribed; a row the delete removes (a merge-at-read
 *     type; a `job` on a host-config kernel) keeps its remedy word for word;
 *  3. {@link sealedOverlayRowOf} finds the holder only in that one cell: a
 *     type with no override channel, two enabled holders, a writable holder
 *     and no holder each answer the bare row; a disabled second holder does
 *     not count.
 */
// Pays the lint root's first load at collection, never inside a clocked case.
import './lint-root-preload.testkit.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { packagesStoringRowBeside, reportSealedOverlayRows, sealedOverlayRowOf } from './protocol-sealed-overlay-report.js';
import { ProtocolWriteGatesFacet } from './protocol-write-gates.js';
import { ProtocolWriteGatesTables } from './protocol-write-gates-tables.js';
import { originGatedRemovalRefusal } from './protocol-packaged-base-refusal.js';

const OLD_REMEDY = 'To keep the change, re-express it as a new item under a new name (a linkage-free clone of the '
    + 'managed item), then delete the stored row; otherwise delete the stored row.';

function censusLine(rows: Parameters<typeof reportSealedOverlayRows>[0]): string[] {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    reportSealedOverlayRows(rows);
    return warn.mock.calls.map((c) => String(c[0]));
}

afterEach(() => vi.restoreAllMocks());

describe('[#39345] the census remedy for a row beside one enabled holder', () => {
    it('names the pair and the declared override, says the row stays at rest, and prescribes no delete', () => {
        const [line, ...rest] = censusLine([{ type: 'doc', name: 'guide', holder: 'com.acme.crm', pair: 'com.acme.crm.custom', basedOn: '2.1.0' }]);
        expect(rest).toEqual([]);
        expect(line).toContain('doc×1 (guide)');
        expect(line).toContain("doc guide in com.acme.crm.custom (overrides: { package: 'com.acme.crm', basedOn: '2.1.0' })");
        expect(line).toContain('declared override');
        expect(line).toContain('stays at rest');
        expect(line).not.toContain('delete the stored row');
    });

    it('CONTROL: rows with no holder the delete door would remove keep the remedy they had, ending the line', () => {
        const [line] = censusLine([{ type: 'page', name: 'managed' }]);
        expect(line!.endsWith(`stay as they are). ${OLD_REMEDY}`)).toBe(true);
        expect(line).not.toContain('declared override');
    });

    it('mixed: the paired row gets its pair, every other row the old remedy', () => {
        const [line] = censusLine([
            { type: 'doc', name: 'guide', holder: 'com.acme.crm', pair: 'com.acme.crm.custom' },
            { type: 'page', name: 'managed' },
        ]);
        expect(line).toContain("doc guide in com.acme.crm.custom (overrides: { package: 'com.acme.crm' })");
        expect(line!.endsWith(`For every other row: ${OLD_REMEDY}`)).toBe(true);
    });

    it('silence on no rows', () => {
        expect(censusLine([])).toEqual([]);
    });
});

/** A host whose registry ships `name` from each of `shippers`, `disabled` among them disabled, `writable` editable in place. */
function hostOf(shippers: string[], opts: { disabled?: string[]; writable?: string[]; environmentId?: string } = {}) {
    const manifests = new Map(shippers.map((id) => [id, { id, version: '1.0.0', namespace: id.split('.').pop() }]));
    const engine = {
        // Booted code packages are read-only artifact sources (`isWritablePackage`).
        manifests: new Set(shippers.filter((id) => !(opts.writable ?? []).includes(id))),
        registry: {
            getPackage: (id: string) => (manifests.has(id) ? { manifest: manifests.get(id) } : undefined),
            isPackageDisabled: (id: string) => (opts.disabled ?? []).includes(id),
        },
    };
    return {
        engine,
        shippedArtifactsOf: () => shippers.map((id) => ({ name: 'guide', _packageId: id })),
        // A name only a writable package ships is not sealed managed content.
        ...deleteDoor(shippers.some((id) => !(opts.writable ?? []).includes(id)), 'environmentId' in opts ? { environmentId: opts.environmentId } : undefined),
    } as any;
}

describe('[#39345] sealedOverlayRowOf: the holder is found only beside one enabled read-only holder of an overridable type', () => {
    it('one enabled holder of a doc: the holder, its pair and its version', () => {
        expect(sealedOverlayRowOf(hostOf(['com.acme.crm']), 'doc', 'guide'))
            .toEqual({ type: 'doc', name: 'guide', holder: 'com.acme.crm', pair: 'com.acme.crm.custom', basedOn: '1.0.0' });
    });

    it('a disabled second holder holds no name', () => {
        expect(sealedOverlayRowOf(hostOf(['com.acme.crm', 'com.acme.ops'], { disabled: ['com.acme.ops'] }), 'doc', 'guide').pair)
            .toBe('com.acme.crm.custom');
    });

    it.each([
        ['a type with no override channel', hostOf(['com.acme.crm']), 'hook', { removalRefused: true }],
        ['two enabled holders', hostOf(['com.acme.crm', 'com.acme.ops']), 'doc', { removalRefused: true }],
        ['a writable holder', hostOf(['com.acme.crm'], { writable: ['com.acme.crm'] }), 'doc', {}],
        ['no holder', hostOf([]), 'doc', {}],
    ])('%s: the bare row', (_cell, host, type, refusal) => {
        expect(sealedOverlayRowOf(host, type, 'guide')).toEqual({ type, name: 'guide', ...refusal });
    });
});

/**
 * The predicates `deleteMetaItem` decides a package-less removal by, over the
 * real type tables: the delete door's verdict (`packagedBaseRefusal`, whose
 * delete limb is `refusePackagedBaseRemoval`), the origin-gated lift, the
 * route, and the kernel's topology (`environmentId`; `undefined` is a
 * host-config kernel). `shipped` says whether a code package ships the name.
 */
function deleteDoor(shipped: boolean, kernel: { environmentId: string | undefined } = { environmentId: 'env_prod' }) {
    const tables: any = ProtocolWriteGatesTables;
    const registryAllowsOverlay = (type: string) => ProtocolWriteGatesFacet.registryAllowsOverlay.call(tables, type);
    const host: any = {
        environmentId: kernel.environmentId,
        isArtifactBacked: () => shipped,
        registryAllowsOverlay,
        isOverlayAllowed: (type: string) => ProtocolWriteGatesFacet.isOverlayAllowed.call({ registryAllowsOverlay, envWritableTypes: () => new Set<string>() } as any, type),
        isRuntimeCreateAllowed: (type: string) => ProtocolWriteGatesFacet.isRuntimeCreateAllowed.call(tables, type),
        mergesOverlayAtRead: (type: string) => ProtocolWriteGatesFacet.mergesOverlayAtRead.call(tables, type),
        isPackagedBaseRefusal: (err: unknown) => ProtocolWriteGatesFacet.isPackagedBaseRefusal(err),
    };
    host.isSealedManagedItem = (type: string, name: string) => ProtocolWriteGatesFacet.isSealedManagedItem(host, type, name);
    host.refusePackagedBaseRemoval = (request: { type: string; name: string }) => ProtocolWriteGatesFacet.refusePackagedBaseRemoval(host, request);
    host.packagedBaseRefusal = (request: { type: string; name: string; operation: 'save' | 'delete' }) => ProtocolWriteGatesFacet.packagedBaseRefusal(host, request);
    host.originGatedRemovalRefusal = (type: string, name: string) => originGatedRemovalRefusal.call(host, type, name);
    return host;
}

describe('[#39652] a sealed row the delete door refuses: the census prescribes no delete', () => {
    it('a hook row beside one holder: the door refuses its delete, and the line says the row stays at rest', () => {
        const row = sealedOverlayRowOf(hostOf(['com.acme.crm']), 'hook', 'guide');
        expect(row).toEqual({ type: 'hook', name: 'guide', removalRefused: true });
        expect(deleteDoor(true).packagedBaseRefusal({ type: 'hook', name: 'guide', operation: 'delete' })).toMatchObject({ code: 'NOT_OVERRIDABLE', status: 403 });
        const [line, ...rest] = censusLine([row]);
        expect(rest).toEqual([]);
        expect(line).toContain('hook×1 (guide)');
        expect(line).toContain('403 NOT_OVERRIDABLE');
        expect(line).toContain('stays at rest');
        expect(line).not.toContain('delete the stored row');
    });

    it('a merge-at-read row (skill) the door removes keeps the old remedy', () => {
        const row = sealedOverlayRowOf(hostOf(['com.acme.crm']), 'skill', 'guide');
        expect(row).toEqual({ type: 'skill', name: 'guide' });
        expect(deleteDoor(true).packagedBaseRefusal({ type: 'skill', name: 'guide', operation: 'delete' })).toBeNull();
        const [line] = censusLine([row]);
        expect(line!.endsWith(`stay as they are). ${OLD_REMEDY}`)).toBe(true);
    });

    it('mixed: paired, refused and removable rows each get their own remedy, the delete only for the removable one', () => {
        const [line] = censusLine([
            { type: 'doc', name: 'guide', holder: 'com.acme.crm', pair: 'com.acme.crm.custom' },
            { type: 'hook', name: 'managed', removalRefused: true },
            { type: 'page', name: 'home' },
        ]);
        expect(line).toContain("doc guide in com.acme.crm.custom (overrides: { package: 'com.acme.crm' })");
        expect(line).toContain('A row of type hook is sealed against removal as well');
        expect(line!.endsWith(`For every other row: ${OLD_REMEDY}`)).toBe(true);
    });
});

describe('[#39652] the census asks the verdict deleteMetaItem applies on the kernel it runs on', () => {
    const HOST_CONFIG = { environmentId: undefined };

    it.each(['queue', 'sharing_rule', 'assignment_rule', 'api'])(
        'host-config %s: the delete takes the raw-engine path and removes the row, so the old remedy stands',
        (type) => {
            expect(sealedOverlayRowOf(hostOf(['com.acme.crm'], HOST_CONFIG), type, 'guide')).toEqual({ type, name: 'guide' });
        },
    );

    // [ADR-0164 D1] `agent`, then `job` ([ADR-0153 D11]), left the raw-engine list
    // above when it became runtime-creatable: its delete now takes the repository path, so the
    // host-config kernel refuses the sealed row as the environment one does.
    it.each(['agent', 'job'])('host-config %s beside one holder: refused, as on an environment kernel', (type) => {
        expect(sealedOverlayRowOf(hostOf(['com.acme.crm'], HOST_CONFIG), type, 'guide')).toEqual({ type, name: 'guide', removalRefused: true });
    });

    it.each(['hook', 'flow', 'action', 'doc', 'mapping', 'agent'])(
        'host-config %s with no single pair: refused on both kernels',
        (type) => {
            const shippers = ['com.acme.crm', 'com.acme.ops'];
            expect(sealedOverlayRowOf(hostOf(shippers, HOST_CONFIG), type, 'guide')).toEqual({ type, name: 'guide', removalRefused: true });
            expect(sealedOverlayRowOf(hostOf(shippers), type, 'guide')).toEqual({ type, name: 'guide', removalRefused: true });
        },
    );

    it.each(['job', 'queue', 'sharing_rule', 'assignment_rule', 'agent', 'api'])(
        'environment %s: the packaged-base removal door refuses it, so the refused remedy',
        (type) => {
            expect(sealedOverlayRowOf(hostOf(['com.acme.crm']), type, 'guide')).toEqual({ type, name: 'guide', removalRefused: true });
        },
    );

    it('the census line on a host-config kernel: the hook is refused, the queue keeps the delete', () => {
        const rows = [
            sealedOverlayRowOf(hostOf(['com.acme.crm'], HOST_CONFIG), 'hook', 'managed'),
            sealedOverlayRowOf(hostOf(['com.acme.crm'], HOST_CONFIG), 'queue', 'nightly'),
        ];
        const [line] = censusLine(rows);
        expect(line).toContain('A row of type hook is sealed against removal as well');
        expect(line).not.toContain('type queue');
        expect(line!.endsWith(`For every other row: ${OLD_REMEDY}`)).toBe(true);
    });
});

describe('[#48176] a row of no package beside a package\'s stored row of the name', () => {
    const row = (type: string, name: string, package_id: string | null) => ({ type, name, package_id });

    it('packagesStoringRowBeside names the packages, sorted, for the package-less row only', () => {
        const old = row('page', 'home', null);
        const records = [old, row('page', 'home', 'com.b.custom'), row('pages', 'home', 'com.a.custom'), row('page', 'other', 'com.c'), row('book', 'home', 'com.d')];
        expect(packagesStoringRowBeside(records, old)).toEqual(['com.a.custom', 'com.b.custom']);
        expect(packagesStoringRowBeside(records, records[1]!)).toEqual([]);
        expect(packagesStoringRowBeside([old], old)).toEqual([]);
    });

    it('the line says it needs no delete and names the row to leave; every other row keeps the remedy it had', () => {
        const [line] = censusLine([
            { type: 'page', name: 'home', beside: ['com.acme.crm.custom'] },
            { type: 'page', name: 'managed', beside: [] },
        ]);
        expect(line).toContain('needs no delete: page home beside the row of com.acme.crm.custom. It stays at rest');
        expect(line).not.toContain('page managed beside');
        expect(line!.endsWith(`For every other row: ${OLD_REMEDY}`)).toBe(true);
    });

    it('alone, it prescribes no delete; past ten rows it counts the rest', () => {
        const [line] = censusLine(Array.from({ length: 12 }, (_, i) => ({ type: 'page', name: `p${i}`, beside: ['com.x'] })));
        expect(line).not.toContain('delete the stored row');
        expect(line).toContain('page p9 beside the row of com.x; +2 more.');
    });

    it('the package\'s own row of the name, reported too, is not told to delete', () => {
        const [line] = censusLine([{ type: 'page', name: 'home', beside: ['com.x'] }, { type: 'page', name: 'home', beside: [] }]);
        expect(line).toContain('page×2');
        expect(line).not.toContain('delete the stored row');
    });

    it('a row the delete refuses, or with a pair of its own, keeps that remedy', () => {
        const [line] = censusLine([{ type: 'hook', name: 'h', removalRefused: true, beside: ['com.x'] }]);
        expect(line).not.toContain('beside the row of');
    });
});
