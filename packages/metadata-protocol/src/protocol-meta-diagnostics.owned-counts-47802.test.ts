// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#47802] A diagnostics sweep scoped to a package counts the items that
// package owns. It also VISITS items of other packages: an object the package
// extends, and the base's item a `.custom` pair overrides. Those stay in
// `scannedItems`, `entries` and `packages`, and are out of `count` and
// `locked`, because the package's own lists do not show them.
//
// Measured before the fix (showcase, fresh boot): `stats.object.count` was 26
// for a package whose object list holds 24; the other two were `sys_user` and
// `sys_organization`, which it extends.

import { describe, expect, it, vi } from 'vitest';
// The source under test reaches a dynamic `@objectstack/lint` import; its first
// load is paid here, at collection (`check:test-source-alias`).
import '@objectstack/lint';
import { getMetaDiagnostics } from './protocol-meta-diagnostics.js';

const BASE = 'com.acme.crm';
const PAIR = `${BASE}.custom`;
const AUTH = 'com.objectstack.plugin-auth';
const EXTENDER = 'com.acme.extender';

const bad = { valid: false, errors: [{ path: 'label', message: 'bad' }] };
const item = (name: string, packageId: string | undefined, more: object = {}) => ({
    name, ...(packageId ? { _packageId: packageId } : {}), _diagnostics: { valid: true }, ...more,
});

/** What the list read answers, per package: its own items and the ones of other packages it touches. */
const LISTED: Record<string, Array<Record<string, unknown>>> = {
    [BASE]: [item('crm_account', BASE), item('crm_lead', BASE, { _lock: 'full' }), item('sys_user', AUTH, { _lock: 'full', _diagnostics: bad })],
    // `crm_account` is the override the pair saved: served as the base's item.
    [PAIR]: [item('crm_account', BASE), item('crm_visit', PAIR)],
    [EXTENDER]: [item('sys_user', AUTH)],
    '*': [item('crm_account', BASE), item('crm_visit', PAIR), item('sys_user', AUTH, { _lock: 'full' }), item('loose', undefined)],
};

function sweep(packageId?: string) {
    const host = {
        getMetaItems: vi.fn(async (r: { packageId?: string }) => ({ items: LISTED[r.packageId ?? '*'] })),
        shippingPackagesOf: () => ({ byName: new Map(), anyName: new Set() }),
        artifactLockLayerAt: () => [],
        isArtifactBacked: () => false,
        servedLockState: (_t: string, _n: string, i: { _lock?: string }) => ({ lock: i._lock ?? 'none' }),
    };
    return getMetaDiagnostics.call(host as never, { type: 'object', ...(packageId ? { packageId } : {}) });
}

describe('[#47802] a package sweep counts the items the package owns', () => {
    it('an extended object is visited, validated and named, and not counted or counted as locked', async () => {
        const res = await sweep(BASE);
        expect(res.stats.object).toEqual({ count: 2, locked: 1, packages: [BASE, AUTH].sort() });
        expect(res.scannedItems).toBe(3);
        expect(res.entries.map((e) => e.name)).toEqual(['sys_user']);
    });

    it("an override counts once: in the base's sweep, not in the pair's", async () => {
        expect((await sweep(PAIR)).stats.object.count).toBe(1);
        expect((await sweep(BASE)).stats.object.count).toBe(2);
    });

    it('a package that only extends counts nothing, and is not refused as unknown', async () => {
        const res = await sweep(EXTENDER);
        expect(res.stats.object).toEqual({ count: 0, locked: 0, packages: [AUTH] });
        expect(res.scannedItems).toBe(1);
    });

    it('CONTROL: with no package every item counts, one bound to none included', async () => {
        const res = await sweep();
        expect(res.stats.object).toEqual({ count: 4, locked: 1, packages: [BASE, PAIR, AUTH].sort() });
        expect(res.scannedItems).toBe(4);
    });
});
