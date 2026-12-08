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
 *  2. [#39652] a row the delete door refuses (`packagedBaseRefusal`, e.g. a
 *     `hook`) is told it stays at rest with no delete prescribed; a row the
 *     door removes (a merge-at-read type) keeps its remedy word for word;
 *  3. {@link sealedOverlayRowOf} finds the holder only in that one cell: a
 *     type with no override channel, two enabled holders, a writable holder
 *     and no holder each answer the bare row; a disabled second holder does
 *     not count.
 */
// Pays the lint root's first load at collection, never inside a clocked case.
import './lint-root-preload.testkit.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { reportSealedOverlayRows, sealedOverlayRowOf } from './protocol-sealed-overlay-report.js';
import { ProtocolWriteGatesFacet } from './protocol-write-gates.js';
import { ProtocolWriteGatesTables } from './protocol-write-gates-tables.js';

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
function hostOf(shippers: string[], opts: { disabled?: string[]; writable?: string[] } = {}) {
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
        packagedBaseRefusal: deleteDoor(shippers.some((id) => !(opts.writable ?? []).includes(id))),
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
 * The delete door's own verdict (`packagedBaseRefusal`, whose delete limb is
 * `refusePackagedBaseRemoval`), over the real overlay-capable table, for a
 * name a code package ships (`sealed`) or none does.
 */
function deleteDoor(sealed: boolean) {
    const host: any = {
        isSealedManagedItem: () => sealed,
        mergesOverlayAtRead: (type: string) => ProtocolWriteGatesFacet.mergesOverlayAtRead.call(ProtocolWriteGatesTables as any, type),
        isPackagedBaseRefusal: (err: unknown) => ProtocolWriteGatesFacet.isPackagedBaseRefusal(err),
    };
    host.refusePackagedBaseRemoval = (request: { type: string; name: string }) => ProtocolWriteGatesFacet.refusePackagedBaseRemoval(host, request);
    return (request: { type: string; name: string; operation: 'save' | 'delete' }) => ProtocolWriteGatesFacet.packagedBaseRefusal(host, request);
}

describe('[#39652] a sealed row the delete door refuses: the census prescribes no delete', () => {
    it('a hook row beside one holder: the door refuses its delete, and the line says the row stays at rest', () => {
        const row = sealedOverlayRowOf(hostOf(['com.acme.crm']), 'hook', 'guide');
        expect(row).toEqual({ type: 'hook', name: 'guide', removalRefused: true });
        expect(deleteDoor(true)({ type: 'hook', name: 'guide', operation: 'delete' })).toMatchObject({ code: 'NOT_OVERRIDABLE', status: 403 });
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
        expect(deleteDoor(true)({ type: 'skill', name: 'guide', operation: 'delete' })).toBeNull();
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
