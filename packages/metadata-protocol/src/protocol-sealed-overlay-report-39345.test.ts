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
 *  2. every other row keeps its remedy word for word;
 *  3. {@link sealedOverlayRowOf} finds the holder only in that one cell: a
 *     type with no override channel, two enabled holders, a writable holder
 *     and no holder each answer the bare row; a disabled second holder does
 *     not count.
 */
// Pays the lint root's first load at collection, never inside a clocked case.
import './lint-root-preload.testkit.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { reportSealedOverlayRows, sealedOverlayRowOf } from './protocol-sealed-overlay-report.js';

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

    it('CONTROL: rows with no holder keep the remedy they had, ending the line', () => {
        const [line] = censusLine([{ type: 'hook', name: 'managed' }]);
        expect(line!.endsWith(`stay as they are). ${OLD_REMEDY}`)).toBe(true);
        expect(line).not.toContain('declared override');
    });

    it('mixed: the paired row gets its pair, every other row the old remedy', () => {
        const [line] = censusLine([
            { type: 'doc', name: 'guide', holder: 'com.acme.crm', pair: 'com.acme.crm.custom' },
            { type: 'hook', name: 'managed' },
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
    return { engine, shippedArtifactsOf: () => shippers.map((id) => ({ name: 'guide', _packageId: id })) } as any;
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
        ['a type with no override channel', hostOf(['com.acme.crm']), 'hook'],
        ['two enabled holders', hostOf(['com.acme.crm', 'com.acme.ops']), 'doc'],
        ['a writable holder', hostOf(['com.acme.crm'], { writable: ['com.acme.crm'] }), 'doc'],
        ['no holder', hostOf([]), 'doc'],
    ])('%s: the bare row', (_cell, host, type) => {
        expect(sealedOverlayRowOf(host, type, 'guide')).toEqual({ type, name: 'guide' });
    });
});
