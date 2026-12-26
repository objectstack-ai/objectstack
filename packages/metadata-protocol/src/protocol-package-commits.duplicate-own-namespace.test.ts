// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44947] A duplicate made on the id both duplicate dialogs prefill
 * (`SOURCE-copy`) takes a namespace of its own, for a long source too.
 *
 * ## The defect, measured on main `6f64f7de8b9`
 *
 * `duplicatePackage` derived the copy's namespace from the last segment of the
 * new id, held to 20 characters (`deriveNamespaceFromPackageId`). For a source
 * whose namespace fills that budget, `-copy` falls past the cut and the copy
 * derived the SOURCE's own namespace, so the install of the copy's package
 * record was refused with `422 NAMESPACE_CONFLICT` on the prefilled id. With
 * the cut ending on a whole word the same happened for shorter segments
 * (`qa1224-ceshi-yingyong` and its copy both derive `qa1224_ceshi`).
 *
 * ## How it is pinned
 *
 * The real protocol over the registry harness of
 * `protocol.duplicate-package-install-refusal.test.ts`: a registry whose
 * namespace gate refuses exactly when another installed package owns the
 * namespace, throwing `NamespaceConflictError`'s envelope. Each case asserts
 * the copy's installed `manifest.namespace`, the copied object's name, and that
 * nothing was refused. Controls: a short namespace is unchanged, an explicit
 * `targetNamespace` still wins as written, and a redirected namespace another
 * package really holds is still refused with the registry's own envelope.
 */
// Pays the lint root's first load at collection, never inside a clocked case.
import './lint-root-preload.testkit.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resolveThrownHttpError } from '@objectstack/types';
import { ObjectStackProtocolImplementation } from './protocol.js';
import { copyNamespaceOf } from './protocol-package-commits.js';

/** `NamespaceConflictError`'s envelope, as `SchemaRegistry.installPackage` throws it. */
function namespaceConflict(namespace: string, existing: string, incoming: string): Error {
    return Object.assign(
        new Error(`Namespace conflict: namespace "${namespace}" is already owned by package "${existing}", `
            + `so package "${incoming}" cannot be installed alongside it.`),
        { name: 'NamespaceConflictError', code: 'NAMESPACE_CONFLICT', status: 422, httpStatus: 422 },
    );
}

/** One source package (its namespace stamped at install) holding one object row; `others` are further installed packages. */
function makeHarness(sourceId: string, sourceNs: string, others: Array<{ id: string; namespace: string }> = []) {
    const rows = [{
        id: 'r_1',
        type: 'object',
        name: `${sourceNs}_ticket`,
        organization_id: null,
        package_id: sourceId,
        state: 'active',
        metadata: JSON.stringify({ name: `${sourceNs}_ticket`, label: 'Ticket' }),
    }];
    const packages = new Map<string, any>();
    const namespaceOwners = new Map<string, string[]>();
    for (const p of [{ id: sourceId, namespace: sourceNs }, ...others]) {
        packages.set(p.id, { manifest: { id: p.id, name: p.id, type: 'app', namespace: p.namespace, version: '1.0.0' } });
        namespaceOwners.set(p.namespace, [...(namespaceOwners.get(p.namespace) ?? []), p.id]);
    }
    const installed: any[] = [];
    const registry: any = {
        getPackage: vi.fn((id: string) => packages.get(id)),
        getNamespaceOwners: vi.fn((ns: string) => [...(namespaceOwners.get(ns) ?? [])]),
        installPackage: vi.fn((manifest: any) => {
            const owner = (namespaceOwners.get(manifest.namespace) ?? []).find((id) => id !== manifest.id);
            if (owner) throw namespaceConflict(manifest.namespace, owner, manifest.id);
            installed.push(manifest);
            const row = { manifest, status: 'installed', enabled: true };
            packages.set(manifest.id, row);
            namespaceOwners.set(manifest.namespace, [...(namespaceOwners.get(manifest.namespace) ?? []), manifest.id]);
            return row;
        }),
        unregisterItem: vi.fn((type: string, id: string) => {
            if (type === 'package') packages.delete(id);
        }),
        unregisterNamespace: vi.fn((ns: string, id: string) => {
            namespaceOwners.set(ns, (namespaceOwners.get(ns) ?? []).filter((o) => o !== id));
        }),
    };
    const engine: any = { find: vi.fn(async () => rows), registry };
    const impl = new ObjectStackProtocolImplementation(engine as never, () => new Map());
    const saveMetaItem = vi.spyOn(impl, 'saveMetaItem' as never);
    (saveMetaItem as any).mockResolvedValue({ success: true } as never);
    return { impl, installed, saveMetaItem };
}

/** The `name` of every item the copy saved. */
function savedNames(saveMetaItem: { mock: { calls: unknown[][] } }): string[] {
    return saveMetaItem.mock.calls.map((args) => (args[0] as { name: string }).name);
}

/** Sources whose prefilled copy id used to derive the source's own namespace. */
const LONG = [
    ['a 19-character namespace', 'com.acme.abcdefghijklmnopqrs', 'abcdefghijklmnopqrs', 'abcdefghijklmno_copy'],
    ['a 20-character namespace', 'com.acme.abcdefghijklmnopqrst', 'abcdefghijklmnopqrst', 'abcdefghijklmno_copy'],
    ['a 20-character namespace of words', 'com.acme.customer-success-hub', 'customer_success_hub', 'customer_copy'],
    ['a long id cut on a word end', 'com.acme.qa1224-ceshi-yingyong', 'qa1224_ceshi', 'qa1224_ceshi_copy'],
] as const;

describe('[#44947] duplicatePackage gives a copy on the prefilled id a namespace of its own', () => {
    let warn: { mockRestore: () => void };
    beforeEach(() => {
        warn = vi.spyOn(console, 'warn').mockImplementation(() => {}) as never;
    });
    afterEach(() => {
        warn.mockRestore();
    });

    for (const [why, sourceId, sourceNs, copyNs] of LONG) {
        it(`duplicates ${why} on '${sourceId}-copy' under '${copyNs}'`, async () => {
            const { impl, installed, saveMetaItem } = makeHarness(sourceId, sourceNs);

            const result = await (impl as any).duplicatePackage({ sourcePackageId: sourceId, targetPackageId: `${sourceId}-copy` });

            expect(result.success).toBe(true);
            expect(installed).toHaveLength(1);
            expect(installed[0].id).toBe(`${sourceId}-copy`);
            expect(installed[0].namespace).toBe(copyNs);
            expect(installed[0].namespace).not.toBe(sourceNs);
            expect(savedNames(saveMetaItem as never)).toEqual([`${copyNs}_ticket`]);
        });
    }

    it('leaves a short namespace as before: the copy derives its own from the id', async () => {
        const { impl, installed, saveMetaItem } = makeHarness('com.acme.leave', 'leave');

        await (impl as any).duplicatePackage({ sourcePackageId: 'com.acme.leave', targetPackageId: 'com.acme.leave-copy' });

        expect(installed[0].namespace).toBe('leave_copy');
        expect(savedNames(saveMetaItem as never)).toEqual(['leave_copy_ticket']);
    });

    it('lets an explicit targetNamespace win as written', async () => {
        const sourceId = 'com.acme.abcdefghijklmnopqrst';
        const { impl, installed } = makeHarness(sourceId, 'abcdefghijklmnopqrst');

        await (impl as any).duplicatePackage({ sourcePackageId: sourceId, targetPackageId: `${sourceId}-copy`, targetNamespace: 'mine' });

        expect(installed[0].namespace).toBe('mine');
    });

    it('still refuses a redirected namespace another package really holds, with the registry\'s envelope', async () => {
        const sourceId = 'com.acme.abcdefghijklmnopqrst';
        const { impl, installed, saveMetaItem } = makeHarness(sourceId, 'abcdefghijklmnopqrst', [
            { id: 'com.acme.first-copy', namespace: 'abcdefghijklmno_copy' },
        ]);

        let err: any;
        try {
            await (impl as any).duplicatePackage({ sourcePackageId: sourceId, targetPackageId: `${sourceId}-copy` });
        } catch (e) {
            err = e;
        }

        const envelope = resolveThrownHttpError(err);
        expect(envelope.status).toBe(422);
        expect(envelope.code).toBe('NAMESPACE_CONFLICT');
        expect(installed).toHaveLength(0);
        expect(saveMetaItem).not.toHaveBeenCalled();
    });
});

describe('[#44947] copyNamespaceOf', () => {
    it.each([
        ['lv', 'lv_copy'],
        ['abcdefghijklmno', 'abcdefghijklmno_copy'],
        ['abcdefghijklmnop', 'abcdefghijklmno_copy'],
        ['customer_success_hub', 'customer_copy'],
        ['abcdefghijklmno_pqrst', 'abcdefghijklmno_copy'],
        ['abcdefghijklmn_opqrst', 'abcdefghijklmn_copy'],
    ])('%s → %s, within the 20-character ceiling', (source, copy) => {
        expect(copyNamespaceOf(source)).toBe(copy);
        expect(copyNamespaceOf(source).length).toBeLessThanOrEqual(20);
    });
});
